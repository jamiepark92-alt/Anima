import CoreImage
import CoreImage.CIFilterBuiltins
import Vision

// The picture work for the art suit (BodySuit.swift): where the suit goes, one repeat of the
// print, and the dressed picture. Plain Core Image and Vision, so it can be tried on a Mac.
enum SuitImage {
  // Where the suit goes, in the person mask's own pixels (upright, origin bottom-left): the
  // person, minus the head (with hair and neck) and the hands. Soft edges, so the real head and
  // hands blend in. Kept at the mask's size: Core Image works a filter out at the size its input
  // has, so a mask shrunk to 1x1 first comes out as one flat value over the whole screen.
  // face: normalized, upright, origin bottom-left. size: the upright picture, pixels.
  static func keepArea(person: CIImage, face: CGRect?, pose: VNHumanBodyPoseObservation?, size: CGSize) -> CIImage? {
    let e = person.extent
    guard e.width > 0, e.height > 0 else { return nil }
    let px = CGRect(x: 0, y: 0, width: e.width, height: e.height)
    var keep = person.transformed(by: CGAffineTransform(translationX: -e.minX, y: -e.minY))
    // A soft hole, in pixels: 0 inside the ellipse, 1 outside.
    func hole(_ centre: CGPoint, _ rx: CGFloat, _ ry: CGFloat) -> CIImage {
      let g = CIFilter.radialGradient()
      g.center = .zero
      g.radius0 = Float(rx * 0.8)
      g.radius1 = Float(rx)
      g.color0 = CIColor(red: 0, green: 0, blue: 0)
      g.color1 = CIColor(red: 1, green: 1, blue: 1)
      return g.outputImage!.transformed(by: CGAffineTransform(scaleX: 1, y: ry / max(rx, 0.001))
        .concatenating(CGAffineTransform(translationX: centre.x, y: centre.y)))
    }
    func cut(_ h: CIImage) {
      keep = h.applyingFilter("CIMultiplyCompositing", parameters: [kCIInputBackgroundImageKey: keep]).cropped(to: px)
    }
    if let face {
      // The head: above the eyes for the hair, down past the chin for the neck.
      cut(hole(CGPoint(x: face.midX * e.width, y: (face.midY + face.height * 0.25) * e.height),
               face.width * 1.0 * e.width, face.height * 1.25 * e.height))
    }
    let points = try? pose?.recognizedPoints(.all)
    if face == nil, let points {
      // No face found (turned away, sunglasses, far off): the head from the body pose instead.
      let head = [VNHumanBodyPoseObservation.JointName.nose, .leftEye, .rightEye, .leftEar, .rightEar]
        .compactMap { points[$0] }.filter { $0.confidence > 0.3 }
        .map { CGPoint(x: $0.location.x * size.width, y: $0.location.y * size.height) }
      if !head.isEmpty {
        let c = CGPoint(x: head.map(\.x).reduce(0, +) / CGFloat(head.count), y: head.map(\.y).reduce(0, +) / CGFloat(head.count))
        // Head size: from the ears, or from the nose down to the neck (shoulders' midpoint).
        var r: CGFloat = 0
        if let l = points[.leftEar], let rr = points[.rightEar], l.confidence > 0.3, rr.confidence > 0.3 {
          r = hypot((l.location.x - rr.location.x) * size.width, (l.location.y - rr.location.y) * size.height) * 0.75
        }
        if let neck = points[.neck], neck.confidence > 0.3 {
          r = max(r, hypot(c.x - neck.location.x * size.width, c.y - neck.location.y * size.height) * 0.85)
        }
        if r > 2 {
          let sx = e.width / size.width, sy = e.height / size.height
          cut(hole(CGPoint(x: c.x * sx, y: (c.y + r * 0.2) * sy), r * 1.05 * sx, r * 1.35 * sy))
        }
      }
    }
    if let points {
      let sx = e.width / size.width, sy = e.height / size.height
      for (wristName, elbowName) in [(VNHumanBodyPoseObservation.JointName.leftWrist, VNHumanBodyPoseObservation.JointName.leftElbow),
                                     (.rightWrist, .rightElbow)] {
        guard let wrist = points[wristName], let elbow = points[elbowName], wrist.confidence > 0.3, elbow.confidence > 0.3 else { continue }
        // In picture pixels, so the hand is round: just past the wrist, half a forearm across.
        let w = CGPoint(x: wrist.location.x * size.width, y: wrist.location.y * size.height)
        let el = CGPoint(x: elbow.location.x * size.width, y: elbow.location.y * size.height)
        let forearm = hypot(w.x - el.x, w.y - el.y)
        guard forearm > 4 else { continue }
        let c = CGPoint(x: w.x + (w.x - el.x) * 0.35, y: w.y + (w.y - el.y) * 0.35)
        let r = forearm * 0.55
        cut(hole(CGPoint(x: c.x * sx, y: c.y * sy), r * sx, r * sy))
      }
    }
    return keep
  }

  // Artwork with its see-through parts see-through (opacity from a separate greyscale image).
  static func cutOut(_ color: CIImage, _ alpha: CIImage) -> CIImage {
    color.applyingFilter("CIBlendWithMask", parameters: [
      kCIInputBackgroundImageKey: CIImage.empty(),
      kCIInputMaskImageKey: alpha.transformed(by: CGAffineTransform(scaleX: color.extent.width / max(alpha.extent.width, 1),
                                                                    y: color.extent.height / max(alpha.extent.height, 1))),
    ])
  }

  // The print: the artwork on a backing of its own darkened average colour (so see-through parts
  // are fabric too), as one picture. Upside down, because the render texture's rows run from the top.
  static func fabric(_ art: CIImage) -> CIImage? {
    guard art.extent.width > 0, art.extent.height > 0, !art.extent.isInfinite else { return nil }
    let placed = art.transformed(by: CGAffineTransform(translationX: -art.extent.minX, y: -art.extent.minY))
    let rect = placed.extent
    let context = CIContext()
    var px = [Float](repeating: 0, count: 4)
    let average = CIFilter.areaAverage()
    average.inputImage = placed
    average.extent = rect
    guard let avg = average.outputImage else { return nil }
    context.render(avg, toBitmap: &px, rowBytes: 16, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBAf, colorSpace: nil)
    let a = max(px[3], 0.01)
    let base = CIImage(color: CIColor(red: CGFloat(px[0] / a * 0.45), green: CGFloat(px[1] / a * 0.45), blue: CGFloat(px[2] / a * 0.45)))
      .cropped(to: rect)
    let flat = placed.composited(over: base)
      .transformed(by: CGAffineTransform(scaleX: 1, y: -1).translatedBy(x: 0, y: -rect.height))
    guard let rendered = context.createCGImage(flat, from: rect) else { return nil }
    return CIImage(cgImage: rendered)
  }

  // The clothes' folds and creases, to keep on the print: 1 = as printed, darker in a crease,
  // lighter on a fold. Only the local light and shadow (brightness minus its blurred surroundings),
  // so dark clothes don't make the print dark (a black jacket would otherwise hide it).
  static func folds(_ picture: CIImage) -> CIImage {
    let rect = picture.extent
    let k: CGFloat = 2.2
    let luma = CIVector(x: 0.299 * k, y: 0.587 * k, z: 0.114 * k, w: 0)
    let negLuma = CIVector(x: -0.299 * k, y: -0.587 * k, z: -0.114 * k, w: 0)
    let near = picture.applyingFilter("CIColorMatrix", parameters: [
      "inputRVector": luma, "inputGVector": luma, "inputBVector": luma,
      "inputAVector": CIVector(x: 0, y: 0, z: 0, w: 1), "inputBiasVector": CIVector(x: 1, y: 1, z: 1, w: 0),
    ])
    let around = picture.clampedToExtent().applyingGaussianBlur(sigma: 18).cropped(to: rect).applyingFilter("CIColorMatrix", parameters: [
      "inputRVector": negLuma, "inputGVector": negLuma, "inputBVector": negLuma,
      "inputAVector": CIVector(x: 0, y: 0, z: 0, w: 0), "inputBiasVector": CIVector(x: 0, y: 0, z: 0, w: 0),
    ])
    return near.applyingFilter("CIAdditionCompositing", parameters: [kCIInputBackgroundImageKey: around])
      .applyingFilter("CIColorClamp", parameters: [
        "inputMinComponents": CIVector(x: 0.55, y: 0.55, z: 0.55, w: 1),
        "inputMaxComponents": CIVector(x: 1.3, y: 1.3, z: 1.3, w: 1),
      ]).cropped(to: rect)
  }

  // The picture (texture space: pixels, origin top-left) with the suit on: the print stretched over
  // the body (`body`: the person's box, picture pixels) as one piece, like a printed bodysuit.
  // keepToPixels: mask pixels -> picture pixels.
  // One body part the fabric is laid along (texture pixels): the print runs from `base` toward
  // `tip` (flames rise from the wrist to the shoulder, the ankle to the hip, the hips to the neck).
  struct Part {
    let base: CGPoint
    let tip: CGPoint
    let width: CGFloat
  }

  // The body parts from the pose's joints (texture pixels, any of them may be missing): torso,
  // upper and lower arms, upper and lower legs, each sized from the shoulder width.
  static func parts(_ joints: [VNHumanBodyPoseObservation.JointName: CGPoint]) -> [Part] {
    guard let ls = joints[.leftShoulder], let rs = joints[.rightShoulder] else { return [] }
    let span = hypot(ls.x - rs.x, ls.y - rs.y)
    guard span > 12 else { return [] }
    func mid(_ a: CGPoint, _ b: CGPoint) -> CGPoint { CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2) }
    // A little past both ends, so neighbouring parts overlap at the joints.
    func part(_ base: CGPoint?, _ tip: CGPoint?, _ k: CGFloat, reach: CGFloat = 0.14) -> Part? {
      guard let base, let tip else { return nil }
      let dx = tip.x - base.x, dy = tip.y - base.y
      guard hypot(dx, dy) > 4 else { return nil }
      return Part(base: CGPoint(x: base.x - dx * reach, y: base.y - dy * reach),
                  tip: CGPoint(x: tip.x + dx * reach, y: tip.y + dy * reach), width: span * k)
    }
    var list: [Part?] = []
    let neck = mid(ls, rs)
    if let lh = joints[.leftHip], let rh = joints[.rightHip] {
      list.append(part(mid(lh, rh), neck, 1.3, reach: 0.18))
    }
    list += [
      part(joints[.leftElbow], ls, 0.44), part(joints[.rightElbow], rs, 0.44),
      part(joints[.leftWrist], joints[.leftElbow], 0.38), part(joints[.rightWrist], joints[.rightElbow], 0.38),
      part(joints[.leftKnee], joints[.leftHip], 0.62), part(joints[.rightKnee], joints[.rightHip], 0.62),
      part(joints[.leftAnkle], joints[.leftKnee], 0.48), part(joints[.rightAnkle], joints[.rightKnee], 0.48),
    ]
    return list.compactMap { $0 }
  }

  // The fabric as a strip along one part. Texture space has y down and the fabric's top is at
  // small y, so its "up" is (0, -1): turned to point from the part's base to its tip.
  private static func strip(_ fabric: CIImage, along part: Part) -> CIImage {
    // The lower part of the print, where it is fullest (a picture's top is often sky or space).
    let whole = fabric.extent
    let f = CGRect(x: whole.minX, y: whole.minY + whole.height * 0.35, width: whole.width, height: whole.height * 0.65)
    let fabric = fabric.cropped(to: f)
    let dx = part.tip.x - part.base.x, dy = part.tip.y - part.base.y
    let length = hypot(dx, dy)
    let angle = atan2(dx / length, -dy / length)
    let transform = CGAffineTransform(translationX: -f.midX, y: -f.midY)
      .concatenating(CGAffineTransform(scaleX: part.width / f.width, y: length / f.height))
      .concatenating(CGAffineTransform(rotationAngle: angle))
      .concatenating(CGAffineTransform(translationX: (part.base.x + part.tip.x) / 2, y: (part.base.y + part.tip.y) / 2))
    return fabric.transformed(by: transform)
  }

  static func dress(_ picture: CIImage, keep: CIImage, keepToPixels: CGAffineTransform, body: CGRect, fabric: CIImage,
                    parts: [Part] = []) -> CIImage {
    let rect = picture.extent
    let mask = keep.transformed(by: keepToPixels).clampedToExtent().applyingGaussianBlur(sigma: 1.5).cropped(to: rect)

    // Underneath: the body's box filled (covers anything the parts miss; the overflow is cut away
    // by the mask). On top: the fabric laid along each body part, so it runs down the arms and
    // legs like a suit's panels and sleeves.
    let f = fabric.extent
    let scale = max(body.width / f.width, body.height / f.height)
    var print = fabric.transformed(by: CGAffineTransform(scaleX: scale, y: scale)
      .concatenating(CGAffineTransform(translationX: body.midX - f.width * scale / 2, y: body.midY - f.height * scale / 2)))
      .clampedToExtent().cropped(to: rect)
    for part in parts {
      print = strip(fabric, along: part).composited(over: print)
    }
    print = print.cropped(to: rect)

    let worn = print.applyingFilter("CIMultiplyCompositing", parameters: [kCIInputBackgroundImageKey: folds(picture)])

    return worn.applyingFilter("CIBlendWithMask", parameters: [
      kCIInputBackgroundImageKey: picture, kCIInputMaskImageKey: mask,
    ]).cropped(to: rect)
  }

  // MARK: - A print on the chest (the "shirt" effect)

  // The artwork as it is (see-through parts stay see-through), upside down for the render texture.
  static func graphic(_ art: CIImage) -> CIImage? {
    guard art.extent.width > 0, art.extent.height > 0, !art.extent.isInfinite else { return nil }
    let placed = art.transformed(by: CGAffineTransform(translationX: -art.extent.minX, y: -art.extent.minY))
    let rect = placed.extent
    let flat = placed.transformed(by: CGAffineTransform(scaleX: 1, y: -1).translatedBy(x: 0, y: -rect.height))
    guard let rendered = CIContext().createCGImage(flat, from: rect) else { return nil }
    return CIImage(cgImage: rendered)
  }

  // Where the chest print goes (upright picture pixels, origin bottom-left): between the shoulders
  // and a little below them when the body pose sees both; otherwise below the face (a selfie
  // rarely shows the shoulders). face: normalized, upright, origin bottom-left.
  static func chest(face: CGRect?, pose: VNHumanBodyPoseObservation?, size: CGSize) -> CGRect? {
    if let points = try? pose?.recognizedPoints(.all), let l = points[.leftShoulder], let r = points[.rightShoulder],
       l.confidence > 0.3, r.confidence > 0.3 {
      let a = CGPoint(x: l.location.x * size.width, y: l.location.y * size.height)
      let b = CGPoint(x: r.location.x * size.width, y: r.location.y * size.height)
      let span = hypot(a.x - b.x, a.y - b.y)
      if span > 8 {
        let top = CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2)
        var w = span * 0.78, drop = span * 0.55
        // Turned sideways the shoulders look close together: the torso's length (shoulders to hips)
        // says how big the chest really is.
        if let hips = points[.root], hips.confidence > 0.3 {
          let torso = hypot(top.x - hips.location.x * size.width, top.y - hips.location.y * size.height)
          w = max(w, torso * 0.55)
          drop = max(drop, torso * 0.33)
        }
        let h = w * 1.1
        let centre = CGPoint(x: top.x, y: top.y - drop)
        return CGRect(x: centre.x - w / 2, y: centre.y - h / 2, width: w, height: h)
      }
    }
    guard let face else { return nil }
    let fw = face.width * size.width, fh = face.height * size.height
    let w = fw * 1.55, h = w * 1.1
    let centre = CGPoint(x: face.midX * size.width, y: face.midY * size.height - fh * 1.75)
    return CGRect(x: centre.x - w / 2, y: centre.y - h / 2, width: w, height: h)
  }

  // The picture (texture space) with the artwork printed on the chest: fitted into `box` (picture
  // pixels), only where the body is (so it never floats off the person), with the shirt's folds.
  static func printOn(_ picture: CIImage, keep: CIImage, keepToPixels: CGAffineTransform, box: CGRect, graphic: CIImage) -> CIImage {
    let rect = picture.extent
    let mask = keep.transformed(by: keepToPixels).clampedToExtent().applyingGaussianBlur(sigma: 1.5).cropped(to: rect)
    let g = graphic.extent
    let scale = min(box.width / g.width, box.height / g.height)
    let print = graphic.transformed(by: CGAffineTransform(scaleX: scale, y: scale)
      .concatenating(CGAffineTransform(translationX: box.midX - g.width * scale / 2, y: box.midY - g.height * scale / 2)))
    let worn = print.applyingFilter("CIMultiplyCompositing", parameters: [kCIInputBackgroundImageKey: folds(picture)])
      // Back to the artwork's own shape (the multiply fills its see-through parts).
      .applyingFilter("CIBlendWithAlphaMask", parameters: [
        kCIInputBackgroundImageKey: CIImage.empty(), kCIInputMaskImageKey: print,
      ])
    return worn.composited(over: picture).applyingFilter("CIBlendWithMask", parameters: [
      kCIInputBackgroundImageKey: picture, kCIInputMaskImageKey: mask,
    ]).cropped(to: rect)
  }
}
