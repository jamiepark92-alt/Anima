import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

// Turns any picture (the user's artwork) into a mask that can be worn on the face: a colour PNG,
// an opacity PNG (white = solid: the art's own transparency, minus soft eye holes, transparent at
// its edges so the face beyond the art stays bare) and where its eyes are. If the art has a face,
// Vision finds its eyes; otherwise the art is centred on the face.
// Plain CoreGraphics only, so the same code is tested on the Mac.
struct ArtMask {
  let width: Int
  let height: Int
  let leftEye: CGPoint   // the eye on the image's left; normalized, origin top-left
  let rightEye: CGPoint
  let foundFace: Bool
  let colorPNG: Data
  let opacityPNG: Data
  let solid: Double      // share of the opacity image that is solid (0–1)

  // eyeHoles: for the face (the holes land on the real eyes: the art is placed so that `leftEye`
  // and `rightEye` sit on them). Off for art worn elsewhere (the T-shirt).
  // lift: for a picture with no transparency (a generated prop on a white background), keep only
  // its subject, as Photos' "lift subject" does (iOS 17+).
  static func make(from data: Data, maxSide: Int = 1024, eyeHoles: Bool = true, lift: Bool = false) -> ArtMask? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,  // apply the photo's rotation
      kCGImageSourceThumbnailMaxPixelSize: maxSide,
    ]
    guard let picture = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    let w = picture.width, h = picture.height
    guard w > 8, h > 8, let srgb = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }

    // Colour: 8-bit sRGB with alpha.
    guard let colorContext = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                       space: srgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let colorPixels = colorContext.data
    else { return nil }
    colorContext.draw(picture, in: CGRect(x: 0, y: 0, width: w, height: h))
    guard let picked = colorContext.makeImage() else { return nil }
    let color = picked

    // Eyes.
    var left = CGPoint(x: 0.34, y: 0.45), right = CGPoint(x: 0.66, y: 0.45), foundFace = false
    let faces = VNDetectFaceLandmarksRequest()
    try? VNImageRequestHandler(cgImage: color, options: [:]).perform([faces])
    if let face = faces.results?.max(by: { $0.boundingBox.width < $1.boundingBox.width }),
       let a = face.landmarks?.leftPupil ?? face.landmarks?.leftEye,
       let b = face.landmarks?.rightPupil ?? face.landmarks?.rightEye {
      func centre(_ region: VNFaceLandmarkRegion2D) -> CGPoint {
        let points = region.pointsInImage(imageSize: CGSize(width: w, height: h))
        let n = CGFloat(max(points.count, 1))
        return CGPoint(x: points.map(\.x).reduce(0, +) / n / CGFloat(w),
                       y: 1 - points.map(\.y).reduce(0, +) / n / CGFloat(h))
      }
      let p = centre(a), q = centre(b)
      if abs(p.x - q.x) > 0.03 {
        (left, right) = p.x < q.x ? (p, q) : (q, p)
        foundFace = true
      }
    }

    // Opacity: start from the art's alpha (same row order as the colour pixels).
    guard let gray = Optional(CGColorSpaceCreateDeviceGray()),
          let opacityContext = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                         space: gray, bitmapInfo: CGImageAlphaInfo.none.rawValue),
          let opacityPixels = opacityContext.data
    else { return nil }
    let rgba = colorPixels.bindMemory(to: UInt8.self, capacity: w * h * 4)
    let alpha = opacityPixels.bindMemory(to: UInt8.self, capacity: w * h)
    for i in 0..<(w * h) { alpha[i] = rgba[i * 4 + 3] }
    var lifted = false
    if lift, (0..<(w * h)).allSatisfy({ alpha[$0] == 255 }) { lifted = liftSubject(color, into: alpha, w, h) }

    // Soft eye holes (CoreGraphics draws with the origin bottom-left).
    let eyeGap = hypot((right.x - left.x) * CGFloat(w), (right.y - left.y) * CGFloat(h))
    for eye in eyeHoles ? [left, right] : [] {
      let cx = eye.x * CGFloat(w), cy = (1 - eye.y) * CGFloat(h)
      for step in 0..<8 {
        let k = 1.3 - CGFloat(step) * 0.05
        let ew = eyeGap * 0.46 * k, eh = eyeGap * 0.26 * k
        opacityContext.setFillColor(gray: 1 - CGFloat(step + 1) / 8, alpha: 1)
        opacityContext.fillEllipse(in: CGRect(x: cx - ew / 2, y: cy - eh / 2, width: ew, height: eh))
      }
    }

    // Transparent rim: the texture repeats its edge pixels beyond the art, so make them clear.
    let rim = 3
    for y in 0..<h {
      for x in 0..<w where x < rim || y < rim || x >= w - rim || y >= h - rim { alpha[y * w + x] = 0 }
    }
    guard var opacity = opacityContext.makeImage() else { return nil }

    var total = 0
    for i in 0..<(w * h) { total += Int(alpha[i]) }

    // A lifted subject: crop to it (plus a clear margin), so it fills the card it is drawn on.
    var out = color, cw = w, ch = h
    if lifted, let box = solidBox(alpha, w, h) {
      let pad = max(4, Int(Double(max(box.width, box.height)) * 0.04))
      let crop = box.insetBy(dx: -CGFloat(pad), dy: -CGFloat(pad)).intersection(CGRect(x: 0, y: 0, width: w, height: h))
      if let c = color.cropping(to: crop), let o = opacity.cropping(to: crop) {
        out = c; opacity = o; cw = c.width; ch = c.height
        // Eye points are normalized to the whole picture: re-measure them in the cropped one.
        func inCrop(_ p: CGPoint) -> CGPoint {
          CGPoint(x: (p.x * CGFloat(w) - crop.minX) / CGFloat(cw), y: (p.y * CGFloat(h) - crop.minY) / CGFloat(ch))
        }
        left = inCrop(left); right = inCrop(right)
      }
    }

    guard let colorPNG = png(out), let opacityPNG = png(opacity) else { return nil }
    return ArtMask(width: cw, height: ch, leftEye: left, rightEye: right, foundFace: foundFace,
                   colorPNG: colorPNG, opacityPNG: opacityPNG, solid: Double(total) / Double(cw * ch * 255))
  }

  // Multiplies the opacity by Vision's foreground mask (all subjects). Unchanged when none is found.
  // The pixels (origin top-left) where the opacity is clearly solid.
  private static func solidBox(_ alpha: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int) -> CGRect? {
    var x0 = w, y0 = h, x1 = -1, y1 = -1
    for y in 0..<h {
      for x in 0..<w where alpha[y * w + x] > 24 {
        x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
      }
    }
    return x1 >= x0 ? CGRect(x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1) : nil
  }

  @discardableResult
  private static func liftSubject(_ image: CGImage, into alpha: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int) -> Bool {
    guard #available(iOS 17.0, macOS 14.0, *) else { return false }
    let request = VNGenerateForegroundInstanceMaskRequest()
    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    guard (try? handler.perform([request])) != nil, let result = request.results?.first,
          !result.allInstances.isEmpty,
          let mask = try? result.generateScaledMaskForImage(forInstances: result.allInstances, from: handler),
          CVPixelBufferGetWidth(mask) == w, CVPixelBufferGetHeight(mask) == h
    else { return false }
    CVPixelBufferLockBaseAddress(mask, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(mask, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(mask) else { return false }
    let row = CVPixelBufferGetBytesPerRow(mask)
    let isFloat = CVPixelBufferGetPixelFormatType(mask) == kCVPixelFormatType_OneComponent32Float
    for y in 0..<h {
      let line = base.advanced(by: y * row)
      for x in 0..<w {
        let v: Float = isFloat ? line.load(fromByteOffset: x * 4, as: Float.self)
                               : Float(line.load(fromByteOffset: x, as: UInt8.self)) / 255
        alpha[y * w + x] = UInt8(Float(alpha[y * w + x]) * min(max(v, 0), 1))
      }
    }
    return true
  }

  private static func png(_ image: CGImage) -> Data? {
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(destination, image, nil)
    return CGImageDestinationFinalize(destination) ? data as Data : nil
  }
}
