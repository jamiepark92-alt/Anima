import CoreImage
import CoreVideo
import Foundation
import MediaPipeTasksVision

// MediaPipe's face mesh (468 points, from Google's canonical face model): where each point sits on
// a face (eye midpoint 0, eye distance 1, y down) and how they join into triangles.
struct MeshTemplate: Decodable {
  let canonical: [[Float]]
  let triangles: [[UInt32]]
}

// Google MediaPipe's face landmarker for the back camera: 3D points all over the face, so a mask
// fits a face that is turned or tilted. Its own face finder needs the face to be large in the
// picture, so it is given a zoomed-in crop around the face Apple's Vision found.
// Used on one queue only (the Vision queue).
final class MeshFace {
  static let cropSize = 256
  let template: MeshTemplate
  private let landmarker: FaceLandmarker
  private let context = CIContext(options: [.cacheIntermediates: false])
  private var crop: CVPixelBuffer?

  init?(model: URL, template url: URL) {
    guard let data = try? Data(contentsOf: url),
          let template = try? JSONDecoder().decode(MeshTemplate.self, from: data) else { return nil }
    let options = FaceLandmarkerOptions()
    options.baseOptions.modelAssetPath = model.path
    options.runningMode = .image
    options.numFaces = 1
    options.minFaceDetectionConfidence = 0.3
    options.minFacePresenceConfidence = 0.3
    guard let landmarker = try? FaceLandmarker(options: options) else { return nil }
    self.template = template
    self.landmarker = landmarker
  }

  // The face's mesh points in camera-buffer pixels, and each point's depth (same pixel scale,
  // negative = nearer the camera), or nil. `box`: Vision's face box (upright, normalized,
  // origin bottom-left).
  func points(buffer: CVPixelBuffer, orientation: CGImagePropertyOrientation, box: CGRect,
              bufferSize: CGSize) -> (points: [CGPoint], z: [CGFloat])? {
    let upright = CIImage(cvPixelBuffer: buffer).oriented(orientation)
    let ext = upright.extent
    let side = max(box.width * ext.width, box.height * ext.height) * 2.2
    let rect = CGRect(x: ext.minX + box.midX * ext.width - side / 2, y: ext.minY + box.midY * ext.height - side / 2,
                      width: side, height: side)
    let scale = CGFloat(Self.cropSize) / side
    let image = upright.clampedToExtent().cropped(to: rect)
      .transformed(by: CGAffineTransform(translationX: -rect.minX, y: -rect.minY).concatenating(CGAffineTransform(scaleX: scale, y: scale)))
    guard let target = cropBuffer() else { return nil }
    context.render(image, to: target, bounds: CGRect(x: 0, y: 0, width: Self.cropSize, height: Self.cropSize),
                   colorSpace: CGColorSpace(name: CGColorSpace.sRGB))
    guard let mpImage = try? MPImage(pixelBuffer: target),
          let result = try? landmarker.detect(image: mpImage),
          let marks = result.faceLandmarks.first, marks.count >= template.canonical.count else { return nil }

    var points: [CGPoint] = [], z: [CGFloat] = []
    points.reserveCapacity(template.canonical.count)
    z.reserveCapacity(template.canonical.count)
    for mark in marks.prefix(template.canonical.count) {
      // Crop (top-left, normalized) -> upright picture (normalized, bottom-left) -> camera buffer.
      let x = rect.minX + CGFloat(mark.x) * side, y = rect.maxY - CGFloat(mark.y) * side
      let p = RearFace.toBuffer(CGPoint(x: (x - ext.minX) / ext.width, y: (y - ext.minY) / ext.height), orientation)
      points.append(CGPoint(x: p.x * bufferSize.width, y: p.y * bufferSize.height))
      z.append(CGFloat(mark.z) * side)
    }
    return (points, z)
  }

  // Distance between the eye centres, in buffer pixels.
  static func eyeGap(_ p: [CGPoint]) -> CGFloat {
    func mid(_ a: Int, _ b: Int) -> CGPoint { CGPoint(x: (p[a].x + p[b].x) / 2, y: (p[a].y + p[b].y) / 2) }
    let l = mid(33, 133), r = mid(362, 263)
    return max(hypot(l.x - r.x, l.y - r.y), 1)
  }

  private func cropBuffer() -> CVPixelBuffer? {
    if let crop { return crop }
    let attrs: [String: Any] = [kCVPixelBufferIOSurfacePropertiesKey as String: [:], kCVPixelBufferCGImageCompatibilityKey as String: true]
    var made: CVPixelBuffer?
    CVPixelBufferCreate(nil, Self.cropSize, Self.cropSize, kCVPixelFormatType_32BGRA, attrs as CFDictionary, &made)
    crop = made
    return made
  }
}
