import Foundation

public enum HitherIntentOutcome: Equatable, Sendable {
  case completed(message: String)
  case refused(message: String)
  case notDelivered
  case unconfirmed
}

public final class HitherIntentBridge: @unchecked Sendable {
  public static let shared = HitherIntentBridge()

  private struct Invocation {
    let id: String
    let name: String
    let parameters: [String: Any]
    let continuation: CheckedContinuation<HitherIntentOutcome, Never>
    var claimed = false
  }

  private let lock = NSLock()
  private var invocations: [Invocation] = []
  private var listener: (@Sendable () -> Void)?

  public init() {}

  public func run(_ name: String, parameters: [String: Any] = [:], timeout: TimeInterval = 22) async -> HitherIntentOutcome {
    let id = UUID().uuidString
    return await withCheckedContinuation { continuation in
      let notify = locked { () -> (@Sendable () -> Void)? in
        invocations.append(Invocation(id: id, name: name, parameters: parameters, continuation: continuation))
        return listener
      }
      DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { [weak self] in
        guard let expired = self?.remove(id) else { return }
        expired.continuation.resume(returning: expired.claimed ? .unconfirmed : .notDelivered)
      }
      notify?()
    }
  }

  func setListener(_ next: (@Sendable () -> Void)?) {
    locked { listener = next }
  }

  func pending() -> [[String: Any]] {
    locked {
      invocations.filter { !$0.claimed }.map { ["id": $0.id, "name": $0.name, "parameters": $0.parameters] }
    }
  }

  func claim(_ id: String) -> Bool {
    locked {
      guard let index = invocations.firstIndex(where: { $0.id == id && !$0.claimed }) else { return false }
      invocations[index].claimed = true
      return true
    }
  }

  func complete(_ id: String, ok: Bool, message: String) {
    remove(id)?.continuation.resume(returning: ok ? .completed(message: message) : .refused(message: message))
  }

  private func remove(_ id: String) -> Invocation? {
    locked {
      guard let index = invocations.firstIndex(where: { $0.id == id }) else { return nil }
      return invocations.remove(at: index)
    }
  }

  private func locked<Value>(_ work: () -> Value) -> Value {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }
}
