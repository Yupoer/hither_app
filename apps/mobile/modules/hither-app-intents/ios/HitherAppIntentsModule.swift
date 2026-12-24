import ExpoModulesCore

public class HitherAppIntentsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("HitherAppIntents")
    Events("onInvocation")

    OnStartObserving {
      HitherIntentBridge.shared.setListener { [weak self] in
        self?.sendEvent("onInvocation")
      }
    }

    OnStopObserving {
      HitherIntentBridge.shared.setListener(nil)
    }

    Function("pendingInvocations") { () -> [[String: Any]] in
      HitherIntentBridge.shared.pending()
    }

    Function("claimInvocation") { (id: String) -> Bool in
      HitherIntentBridge.shared.claim(id)
    }

    Function("completeInvocation") { (id: String, ok: Bool, message: String) in
      HitherIntentBridge.shared.complete(id, ok: ok, message: message)
    }
  }
}
