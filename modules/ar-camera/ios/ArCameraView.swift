import ARKit
import Combine
import ExpoModulesCore
import RealityKit
import UIKit

// A live camera with ARKit world tracking. Tapping places a plane in the sky along the
// tapped direction; it is pinned to the world, not the screen, so it stays put while the
// phone moves and flies a slow circle around the spot where it was placed.
class ArCameraView: ExpoView, ARSessionDelegate {
  let onPlaced = EventDispatcher()
  let onTrackingChange = EventDispatcher()

  private let arView = ARView(frame: .zero, cameraMode: .ar, automaticallyConfigureSession: false)
  private var flights: [Flight] = []
  private var updates: Cancellable?
  private var running = false

  // How far away a new plane is placed, how wide its loop is, and how fast it flies.
  private let placeDistance: Float = 12
  private let loopRadius: Float = 3
  private let turnSpeed: Float = 0.45  // radians per second

  private struct Flight {
    let anchor: AnchorEntity
    let plane: Entity
    var angle: Float
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    arView.session.delegate = self
    arView.renderOptions.insert(.disableMotionBlur)
    addSubview(arView)

    let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
    arView.addGestureRecognizer(tap)

    updates = arView.scene.subscribe(to: SceneEvents.Update.self) { [weak self] event in
      self?.fly(by: Float(event.deltaTime))
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    arView.frame = bounds
  }

  // Run the camera only while the view is on screen, so it never fights expo-camera
  // in Jamie's Camera tab for the hardware.
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil { start() } else { stop() }
  }

  deinit {
    updates?.cancel()
    arView.session.pause()
  }

  private func start() {
    guard !running, ARWorldTrackingConfiguration.isSupported else { return }
    let config = ARWorldTrackingConfiguration()
    config.worldAlignment = .gravity
    config.environmentTexturing = .automatic
    clear()
    arView.session.run(config, options: [.resetTracking, .removeExistingAnchors])
    running = true
  }

  private func stop() {
    guard running else { return }
    arView.session.pause()
    running = false
  }

  func clear() {
    for flight in flights { flight.anchor.removeFromParent() }
    flights.removeAll()
    onPlaced(["count": 0])
  }

  @objc private func handleTap(_ gesture: UITapGestureRecognizer) {
    let point = gesture.location(in: arView)
    guard let ray = arView.ray(through: point) else { return }

    // The sky has no surface to hit, so the plane goes a fixed distance along the tap.
    // The loop is centred one radius further out so the plane starts where you tapped.
    let direction = simd_normalize(ray.direction)
    let start = ray.origin + direction * placeDistance
    var outward = SIMD3<Float>(direction.x, 0, direction.z)
    if simd_length(outward) < 0.001 { outward = [0, 0, -1] }  // tapped straight up or down
    outward = simd_normalize(outward)
    let center = start + outward * loopRadius

    let anchor = AnchorEntity(world: center)
    let plane = Self.makePlane()
    anchor.addChild(plane)
    arView.scene.addAnchor(anchor)

    // Angle on the loop that puts the plane at the tapped point.
    let angle = atan2(-outward.z, -outward.x)
    var flight = Flight(anchor: anchor, plane: plane, angle: angle)
    place(&flight)
    flights.append(flight)
    onPlaced(["count": flights.count])
  }

  private func fly(by seconds: Float) {
    guard !flights.isEmpty else { return }
    for index in flights.indices {
      flights[index].angle += turnSpeed * seconds
      place(&flights[index])
    }
  }

  // Position on a level circle, with a gentle rise and fall, nose along the direction of
  // travel and wings banked into the turn.
  private func place(_ flight: inout Flight) {
    let a = flight.angle
    let bob = sin(a * 2) * 0.25
    flight.plane.position = [cos(a) * loopRadius, bob, sin(a) * loopRadius]

    let heading = simd_normalize(SIMD3<Float>(-sin(a), cos(a * 2) * 0.08, cos(a)))
    let face = simd_quatf(from: [0, 0, -1], to: heading)
    let bank = simd_quatf(angle: -0.35, axis: heading)
    flight.plane.orientation = bank * face
  }

  // A simple low-poly plane built from boxes, nose pointing along -Z. Wingspan about
  // 2.4 m, so at 12 m away it reads as a small aircraft overhead.
  private static func makePlane() -> Entity {
    let body = SimpleMaterial(color: .white, roughness: 0.35, isMetallic: false)
    let trim = SimpleMaterial(color: UIColor(red: 0.85, green: 0.12, blue: 0.15, alpha: 1), roughness: 0.4, isMetallic: false)
    let glass = SimpleMaterial(color: UIColor(white: 0.12, alpha: 1), roughness: 0.1, isMetallic: true)

    func part(_ mesh: MeshResource, _ material: SimpleMaterial, _ position: SIMD3<Float>) -> ModelEntity {
      let entity = ModelEntity(mesh: mesh, materials: [material])
      entity.position = position
      return entity
    }

    let plane = Entity()
    plane.addChild(part(.generateBox(width: 0.32, height: 0.32, depth: 2.0, cornerRadius: 0.14), body, [0, 0, 0]))
    plane.addChild(part(.generateSphere(radius: 0.17), trim, [0, 0, -1.0]))
    plane.addChild(part(.generateBox(width: 0.22, height: 0.12, depth: 0.4, cornerRadius: 0.05), glass, [0, 0.17, -0.5]))
    plane.addChild(part(.generateBox(width: 2.4, height: 0.06, depth: 0.5, cornerRadius: 0.02), trim, [0, -0.04, -0.15]))
    plane.addChild(part(.generateBox(width: 0.9, height: 0.05, depth: 0.28, cornerRadius: 0.02), trim, [0, 0.02, 0.85]))
    plane.addChild(part(.generateBox(width: 0.05, height: 0.5, depth: 0.32, cornerRadius: 0.02), body, [0, 0.26, 0.86]))
    return plane
  }

  // MARK: - ARSessionDelegate

  func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
    let state: String
    switch camera.trackingState {
    case .normal: state = "normal"
    case .notAvailable: state = "unavailable"
    case .limited: state = "limited"
    }
    onTrackingChange(["state": state])
  }
}
