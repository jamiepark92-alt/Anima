import ARKit
import ExpoModulesCore

public class ArCameraModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ArCamera")

    // World tracking needs an A12 chip or later; every iPhone since the XS has one.
    Function("isSupported") { () -> Bool in
      ARWorldTrackingConfiguration.isSupported
    }

    View(ArCameraView.self) {
      Events("onPlaced", "onTrackingChange")

      AsyncFunction("clear") { (view: ArCameraView) in
        view.clear()
      }
    }
  }
}
