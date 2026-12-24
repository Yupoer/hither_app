import Foundation

@main
struct HitherIntentBridgeTests {
  static func main() async {
    let bridge = HitherIntentBridge()

    async let waiting = bridge.run("start_journey", parameters: ["to": "museum"], timeout: 5)
    while bridge.pending().isEmpty { await Task.yield() }
    let invocation = bridge.pending()[0]
    let id = invocation["id"] as! String
    precondition(invocation["name"] as? String == "start_journey")
    precondition((invocation["parameters"] as? [String: String]) == ["to": "museum"])
    precondition(bridge.claim(id), "a request that arrived before the app listened can still be claimed")
    precondition(!bridge.claim(id), "a request runs once")
    precondition(bridge.pending().isEmpty)
    bridge.complete(id, ok: true, message: "done")
    bridge.complete(id, ok: false, message: "late")
    let completed = await waiting
    precondition(completed == .completed(message: "done"), "the first answer wins")

    let answering = HitherIntentBridge()
    answering.setListener {
      for invocation in answering.pending() {
        let id = invocation["id"] as! String
        if answering.claim(id) { answering.complete(id, ok: false, message: "leader only") }
      }
    }
    let outcomes = await withTaskGroup(of: HitherIntentOutcome.self) { group in
      for _ in 0..<256 { group.addTask { await answering.run("stop_journey", timeout: 5) } }
      return await group.reduce(into: []) { $0.append($1) }
    }
    precondition(outcomes.count == 256 && outcomes.allSatisfy { $0 == .refused(message: "leader only") })

    let ignored = await bridge.run("stop_journey", timeout: 0.05)
    precondition(ignored == .notDelivered, "an unclaimed request changed nothing")
    precondition(bridge.pending().isEmpty, "an expired request cannot run later")

    async let unanswered = bridge.run("stop_journey", timeout: 0.3)
    while bridge.pending().isEmpty { await Task.yield() }
    precondition(bridge.claim(bridge.pending()[0]["id"] as! String))
    let unconfirmed = await unanswered
    precondition(unconfirmed == .unconfirmed, "a claimed request without an answer may have changed something")
    print("HitherIntentBridge tests passed")
  }
}
