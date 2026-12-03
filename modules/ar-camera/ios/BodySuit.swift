import ARKit
import CoreImage
import CoreImage.CIFilterBuiltins
import Metal
import UIKit
import RealityKit
import Vision

// "suit": the person's body wears the artwork like printed fabric, on either camera. Their head
// and hands stay real; only their clothes change.
// - Apple's person cut-out (Vision) finds where the body is. On iOS 17 and later it tells people
//   apart, so only the person whose face is found gets the suit (one person for now).
// - The face (Vision) is left out with the hair and neck, and the hands (Vision body pose) too.
// - The artwork is repeated over the body like a print, sized to the face and pinned to it so it
//   moves with the person. The clothes' own light and shadow are kept, so folds still show.
// Drawn over the camera picture in ARView's post-process step, so the recording has it too.
final class BodySuit {
  private let queue = DispatchQueue(label: "anima.body-suit", qos: .userInteractive)
  private let lock = NSLock()

  // The latest look at the person (behind `lock`). View space: normalized, origin top-left.
  private struct Look {
    let keep: CIImage      // where the suit goes: 1 = suit, 0 = leave the picture as it is (mask pixels)
    let keepToView: CGAffineTransform  // mask pixels -> view
    let body: CGRect       // the person's box: the print is stretched over it
    let joints: [VNHumanBodyPoseObservation.JointName: CGPoint]  // body pose (view), the suit's parts follow it
    let at: TimeInterval
  }
  private var look: Look?
  private var fabric: CIImage?  // the print: the artwork on a matching backing colour

  // Main thread.
  private var busy = false
  private var joints: [VNHumanBodyPoseObservation.JointName: CGPoint] = [:]
  private var body: CGRect?
  private(set) var passes = 0
  private(set) var people = 0
  private(set) var faces = 0
  private(set) var ms = 0.0
  private(set) var artStatus = "loading"
  private var kind = ""

  // Vision queue only.
  private var lastFace: CGRect?
  private var attempt = 0
  private let faceRequest = VNDetectFaceRectanglesRequest()
  private let poseRequest = VNDetectHumanBodyPoseRequest()
  private let personRequest: VNRequest

  // Render thread only.
  // Made up front and warmed up off screen (see `warmUp`), so turning the suit on never stalls.
  private let device = MTLCreateSystemDefaultDevice()
  private let context: CIContext?
  private var output: MTLTexture?

  // "shirt": the artwork printed on the chest instead of over the whole body.
  let chest: Bool

  // art: file:// or data: URI of the artwork; empty = the fire artwork.
  init(art: String, chest: Bool = false) {
    self.chest = chest
    context = device.map { CIContext(mtlDevice: $0, options: [.cacheIntermediates: false]) }
    if #available(iOS 17.0, *) {
      personRequest = VNGeneratePersonInstanceMaskRequest()
    } else {
      let r = VNGeneratePersonSegmentationRequest()
      r.qualityLevel = .balanced
      r.outputPixelFormat = kCVPixelFormatType_OneComponent8
      personRequest = r
    }
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let made = Self.makeFabric(art, chest: chest)
      DispatchQueue.main.async { self?.artStatus = made == nil ? "failed" : "ready" }
      guard let self, let made else { return }
      self.lock.lock()
      self.fabric = made
      self.lock.unlock()
      self.warmUp(made)
      self.lock.lock()
      self.lock.unlock()
    }
  }

  func resetCounts() {
    passes = 0
    people = 0
    faces = 0
    ms = 0
  }

  var state: String {
    let avg = passes > 0 ? Int(ms / Double(passes)) : 0
    return "art \(artStatus), \(kind.isEmpty ? "no person yet" : kind), person in \(people)/\(passes) looks, face in \(faces), \(avg) ms per look"
  }

  // MARK: - Looking at the person (every camera frame; skipped while the last look is running)

  func update(frame: ARFrame, view: ARView) {
    guard !busy else { return }
    busy = true
    let buffer = frame.capturedImage
    let viewSize = view.bounds.size
    let orientation = view.window?.windowScene?.interfaceOrientation ?? .portrait
    let display = frame.displayTransform(for: orientation, viewportSize: viewSize)
    let width = CVPixelBufferGetWidth(buffer), height = CVPixelBufferGetHeight(buffer)

    queue.async { [weak self] in
      guard let self else { return }
      let t0 = CACurrentMediaTime()
      let upright = RearFace.orientation(display)
      let sideways = upright == .left || upright == .right
      let size = CGSize(width: sideways ? height : width, height: sideways ? width : height)  // upright, pixels
      // Upright picture (normalized, origin bottom-left) -> view (normalized, origin top-left).
      let toView = Self.uprightToBuffer(upright).concatenating(display)
      let handler = VNImageRequestHandler(cvPixelBuffer: buffer, orientation: upright)

      let face = self.findFace(handler)
      try? handler.perform([self.personRequest, self.poseRequest])
      let found = self.personMask(handler, face: face)
      // Kept in the mask's own pixels until drawing: Core Image works out a filter at the size its
      // input has, so a mask shrunk to 1x1 first would come out as one flat value over the screen.
      var keep: (image: CIImage, toView: CGAffineTransform)?
      if let found, let area = SuitImage.keepArea(person: found.mask, face: face, pose: self.poseRequest.results?.first, size: size) {
        keep = (area, CGAffineTransform(scaleX: 1 / area.extent.width, y: 1 / area.extent.height).concatenating(toView))
      }
      // Where the print goes on screen (normalized view): the person's box, or for the shirt the chest.
      var body: CGRect?
      var area: CGRect? = found?.box
      if self.chest {
        area = SuitImage.chest(face: face, pose: self.poseRequest.results?.first, size: size).map {
          CGRect(x: $0.minX / size.width, y: $0.minY / size.height, width: $0.width / size.width, height: $0.height / size.height)
        }
      }
      if let box = area {
        let corners = [CGPoint(x: box.minX, y: box.minY), CGPoint(x: box.maxX, y: box.minY),
                       CGPoint(x: box.minX, y: box.maxY), CGPoint(x: box.maxX, y: box.maxY)].map { $0.applying(toView) }
        let xs = corners.map(\.x), ys = corners.map(\.y)
        body = CGRect(x: xs.min()!, y: ys.min()!, width: xs.max()! - xs.min()!, height: ys.max()! - ys.min()!)
      }
      // The body's joints on screen (normalized view), for laying the fabric along each part.
      var joints: [VNHumanBodyPoseObservation.JointName: CGPoint] = [:]
      if !self.chest, let points = try? self.poseRequest.results?.first?.recognizedPoints(.all) {
        for (name, point) in points where point.confidence > 0.3 { joints[name] = point.location.applying(toView) }
      }
      let took = (CACurrentMediaTime() - t0) * 1000
      DispatchQueue.main.async {
        self.busy = false
        self.passes += 1
        self.ms += took
        guard let keep else { return }
        self.people += 1
        if face != nil { self.faces += 1 }
        self.kind = found?.kind ?? ""
        // Steadier print: ease toward the new box (a jump, e.g. a new person, moves it at once).
        if let body {
          if let old = self.body, abs(old.midX - body.midX) < 0.25, abs(old.midY - body.midY) < 0.25 {
            let t: CGFloat = 0.35
            self.body = CGRect(x: old.minX + (body.minX - old.minX) * t, y: old.minY + (body.minY - old.minY) * t,
                               width: old.width + (body.width - old.width) * t, height: old.height + (body.height - old.height) * t)
          } else {
            self.body = body
          }
        }
        guard let box = self.body else { return }
        // Steadier parts: each joint eases toward where it was just seen.
        var steady = joints
        for (name, p) in joints {
          if let old = self.joints[name], hypot(old.x - p.x, old.y - p.y) < 0.15 {
            steady[name] = CGPoint(x: old.x + (p.x - old.x) * 0.5, y: old.y + (p.y - old.y) * 0.5)
          }
        }
        self.joints = steady
        let look = Look(keep: keep.image, keepToView: keep.toView, body: box, joints: steady, at: CACurrentMediaTime())
        self.lock.lock()
        self.look = look
        self.lock.unlock()
      }
    }
  }

  // The biggest face (upright, normalized, origin bottom-left). Small faces need a closer look:
  // around the last face, else the whole picture, the middle or the centre, in turn.
  private func findFace(_ handler: VNImageRequestHandler) -> CGRect? {
    for region in RearFace.regions(last: lastFace, attempt: attempt) {
      faceRequest.regionOfInterest = region
      try? handler.perform([faceRequest])
      if let face = faceRequest.results?.max(by: { $0.boundingBox.width < $1.boundingBox.width }) {
        lastFace = face.boundingBox
        return face.boundingBox
      }
    }
    lastFace = nil
    attempt += 1
    return nil
  }

  // The person's cut-out (upright, 1 = person). With several people: the one whose face was found.
  private func personMask(_ handler: VNImageRequestHandler, face: CGRect?) -> (mask: CIImage, kind: String, box: CGRect?)? {
    if #available(iOS 17.0, *) {
      guard let request = personRequest as? VNGeneratePersonInstanceMaskRequest,
            let observation = request.results?.first, !observation.allInstances.isEmpty else { return nil }
      var instances = observation.allInstances
      var kind = "everyone (\(instances.count))"
      if let face, let label = Self.label(observation.instanceMask, at: CGPoint(x: face.midX, y: face.midY)), label > 0 {
        instances = IndexSet(integer: label)
        kind = "one person of \(observation.allInstances.count)"
      }
      guard let mask = try? observation.generateScaledMaskForImage(forInstances: instances, from: handler) else { return nil }
      return (CIImage(cvPixelBuffer: mask), kind, Self.box(observation.instanceMask) { instances.contains(Int($0)) })
    }
    guard let request = personRequest as? VNGeneratePersonSegmentationRequest,
          let mask = request.results?.first?.pixelBuffer else { return nil }
    return (CIImage(cvPixelBuffer: mask), "everyone", Self.box(mask) { $0 > 127 })
  }

  // The box (upright, normalized, origin bottom-left) of the pixels `inside` accepts, in a one-byte
  // mask (the low-resolution person labels, or the cut-out), skipping rows and columns for speed.
  private static func box(_ buffer: CVPixelBuffer, inside: (UInt8) -> Bool) -> CGRect? {
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(buffer) else { return nil }
    let w = CVPixelBufferGetWidth(buffer), h = CVPixelBufferGetHeight(buffer), row = CVPixelBufferGetBytesPerRow(buffer)
    let step = max(1, min(w, h) / 160)
    var minX = w, maxX = -1, minY = h, maxY = -1
    for y in stride(from: 0, to: h, by: step) {
      let line = base.advanced(by: y * row).assumingMemoryBound(to: UInt8.self)
      for x in stride(from: 0, to: w, by: step) where inside(line[x]) {
        minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y)
      }
    }
    guard maxX >= minX, maxY >= minY else { return nil }
    let fw = CGFloat(w), fh = CGFloat(h)
    return CGRect(x: CGFloat(minX) / fw, y: 1 - CGFloat(maxY + step) / fh,
                  width: CGFloat(maxX - minX + step) / fw, height: CGFloat(maxY - minY + step) / fh)
  }

  // Which person is at a point (upright, normalized, origin bottom-left): 0 = nobody.
  private static func label(_ buffer: CVPixelBuffer, at p: CGPoint) -> Int? {
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(buffer) else { return nil }
    let w = CVPixelBufferGetWidth(buffer), h = CVPixelBufferGetHeight(buffer)
    let x = min(w - 1, max(0, Int(p.x * CGFloat(w)))), y = min(h - 1, max(0, Int((1 - p.y) * CGFloat(h))))
    return Int(base.advanced(by: y * CVPixelBufferGetBytesPerRow(buffer)).load(fromByteOffset: x, as: UInt8.self))
  }

  // Upright picture (normalized, origin bottom-left) -> camera buffer (normalized, origin top-left).
  private static func uprightToBuffer(_ o: CGImagePropertyOrientation) -> CGAffineTransform {
    let p0 = RearFace.toBuffer(.zero, o), px = RearFace.toBuffer(CGPoint(x: 1, y: 0), o), py = RearFace.toBuffer(CGPoint(x: 0, y: 1), o)
    return CGAffineTransform(a: px.x - p0.x, b: px.y - p0.y, c: py.x - p0.x, d: py.y - p0.y, tx: p0.x, ty: p0.y)
  }

  // MARK: - The artwork

  // The artwork (or the fire artwork), cut out, made into one repeat of the print.
  private static func makeFabric(_ uri: String, chest: Bool) -> CIImage? {
    var art: CIImage?
    if uri.isEmpty {
      if let bundle = Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle").flatMap(Bundle.init(url:)),
         // The flames only (the mask's face would print eyes and a mouth on the body).
         let colorURL = bundle.url(forResource: "fire-mask-top", withExtension: "png"),
         let alphaURL = bundle.url(forResource: "fire-mask-top-alpha", withExtension: "png"),
         let color = CIImage(contentsOf: colorURL), let alpha = CIImage(contentsOf: alphaURL) {
        art = SuitImage.cutOut(color, alpha)
      }
    } else {
      let url = uri.hasPrefix("/") ? URL(fileURLWithPath: uri) : URL(string: uri)
      if let url, let data = try? Data(contentsOf: url), let made = ArtMask.make(from: data, eyeHoles: false),
         let color = CIImage(data: made.colorPNG), let alpha = CIImage(data: made.opacityPNG) {
        art = SuitImage.cutOut(color, alpha)
      }
    }
    return art.flatMap(chest ? SuitImage.graphic : SuitImage.fabric)
  }

  // MARK: - Drawing (ARView's post-process step, every frame)

  // Core Image builds its GPU programs the first time it draws a picture like this (over a second
  // on the phone): draw one off screen first, at the screen's size.
  private func warmUp(_ fabric: CIImage) {
    guard let context, let device, let queue = device.makeCommandQueue() else { return }
    let size = UIScreen.main.nativeBounds.size
    let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm_srgb, width: Int(size.width), height: Int(size.height), mipmapped: false)
    d.usage = [.shaderRead, .shaderWrite, .renderTarget]
    d.storageMode = .private
    guard let target = device.makeTexture(descriptor: d), let buffer = queue.makeCommandBuffer() else { return }
    let rect = CGRect(origin: .zero, size: size)
    let picture = CIImage(color: CIColor(red: 0.4, green: 0.4, blue: 0.4)).cropped(to: rect)
    let keep = CIImage(color: CIColor(red: 1, green: 1, blue: 1)).cropped(to: CGRect(x: 0, y: 0, width: 512, height: 384))
    let dressed = draw(picture, keep: keep, keepToPixels: CGAffineTransform(scaleX: size.width / 512, y: size.height / 384),
                       box: rect.insetBy(dx: size.width * 0.3, dy: size.height * 0.2), art: fabric)
    let destination = CIRenderDestination(mtlTexture: target, commandBuffer: buffer)
    destination.isFlipped = false
    _ = try? context.startTask(toRender: dressed, from: rect, to: destination, at: .zero)
    buffer.commit()
    buffer.waitUntilCompleted()
  }

  // The suit over the whole body, or the shirt's print on the chest.
  private func draw(_ picture: CIImage, keep: CIImage, keepToPixels: CGAffineTransform, box: CGRect, art: CIImage,
                    parts: [SuitImage.Part] = []) -> CIImage {
    chest
      ? SuitImage.printOn(picture, keep: keep, keepToPixels: keepToPixels, box: box, graphic: art)
      : SuitImage.dress(picture, keep: keep, keepToPixels: keepToPixels, body: box, fabric: art, parts: parts)
  }

  // The camera picture with the suit on, or nil when there is no one to dress (draw as usual).
  func render(_ frame: ARView.PostProcessContext) -> MTLTexture? {
    lock.lock()
    let look = self.look, fabric = self.fabric
    lock.unlock()
    guard let look, let fabric, CACurrentMediaTime() - look.at < 2.0 else { return nil }  // kept through a slow moment
    let source = frame.sourceColorTexture
    if output == nil || output!.width != source.width || output!.height != source.height || output!.pixelFormat != source.pixelFormat {
      let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: source.pixelFormat, width: source.width,
                                                       height: source.height, mipmapped: false)
      d.usage = [.shaderRead, .shaderWrite, .renderTarget]
      d.storageMode = .private
      output = frame.device.makeTexture(descriptor: d)
    }
    guard let context, let output, let picture = CIImage(mtlTexture: source) else { return nil }
    // Texture space: pixels, origin top-left (rows run down), the same way as the view.
    let w = CGFloat(source.width), h = CGFloat(source.height), rect = CGRect(x: 0, y: 0, width: w, height: h)
    let dressed = draw(picture, keep: look.keep, keepToPixels: look.keepToView.concatenating(CGAffineTransform(scaleX: w, y: h)),
                       box: CGRect(x: look.body.minX * w, y: look.body.minY * h, width: look.body.width * w, height: look.body.height * h),
                       art: fabric,
                       parts: SuitImage.parts(look.joints.mapValues { CGPoint(x: $0.x * w, y: $0.y * h) }))
    let destination = CIRenderDestination(mtlTexture: output, commandBuffer: frame.commandBuffer)
    destination.isFlipped = false
    guard (try? context.startTask(toRender: dressed, from: rect, to: destination, at: .zero)) != nil else { return nil }
    return output
  }
}
