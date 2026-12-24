internal import AppIntents
internal import Foundation
internal import HitherAppIntents

enum HitherIntentError: Error, CustomLocalizedStringResourceConvertible {
  case refused(String)
  case notDelivered
  case unconfirmed

  var localizedStringResource: LocalizedStringResource {
    switch self {
    case .refused(let reason): return "\(reason)"
    case .notDelivered: return "Hithera isn't ready, so nothing was changed. Open your team's map and try again."
    case .unconfirmed: return "Hithera didn't confirm in time. Check the app before trying again."
    }
  }
}

func runInHithera(_ name: String, _ parameters: [String: Any] = [:]) async throws -> IntentDialog {
  switch await HitherIntentBridge.shared.run(name, parameters: parameters) {
  case .completed(let message): return "\(message)"
  case .refused(let message): throw HitherIntentError.refused(message)
  case .notDelivered: throw HitherIntentError.notDelivered
  case .unconfirmed: throw HitherIntentError.unconfirmed
  }
}

private func gatheringParameters(_ place: HitherPlaceEntity, _ meetTime: Date?) -> [String: Any] {
  var parameters: [String: Any] = ["place": place.parameters]
  if let meetTime { parameters["meetAtMs"] = meetTime.timeIntervalSince1970 * 1000 }
  return parameters
}

struct SearchPlacesIntent: AppIntent {
  static let title: LocalizedStringResource = "Search places"
  static let description = IntentDescription("Finds places that can be used as a gathering point.")

  @Parameter(title: "Search text", requestValueDialog: "What place are you looking for?")
  var query: String

  func perform() async throws -> some ReturnsValue<[HitherPlaceEntity]> & ProvidesDialog {
    let places = try await HitherPlaceQuery().entities(matching: query)
    guard !places.isEmpty else { return .result(value: [], dialog: "No places found for \(query).") }
    let names = places.prefix(3).map(\.place.name).formatted(.list(type: .and))
    return .result(value: places, dialog: "Found \(names).")
  }
}

struct SetGatheringPointIntent: AppIntent {
  static let title: LocalizedStringResource = "Set the gathering point"
  static let description = IntentDescription("Makes a place your team's next gathering point.")
  static let openAppWhenRun = true

  @Parameter(title: "Place", requestValueDialog: "Where should everyone gather?")
  var place: HitherPlaceEntity

  @Parameter(title: "Gathering time")
  var meetTime: Date?

  static var parameterSummary: some ParameterSummary {
    Summary("Set the gathering point to \(\.$place)") { \.$meetTime }
  }

  func perform() async throws -> some ProvidesDialog {
    .result(dialog: try await runInHithera("set_gathering_point", gatheringParameters(place, meetTime)))
  }
}

struct AddGatheringPointIntent: AppIntent {
  static let title: LocalizedStringResource = "Add a gathering point"
  static let description = IntentDescription("Adds a place to the end of today's itinerary.")
  static let openAppWhenRun = true

  @Parameter(title: "Place", requestValueDialog: "Which place should be added?")
  var place: HitherPlaceEntity

  @Parameter(title: "Gathering time")
  var meetTime: Date?

  static var parameterSummary: some ParameterSummary {
    Summary("Add \(\.$place) to today's itinerary") { \.$meetTime }
  }

  func perform() async throws -> some ProvidesDialog {
    .result(dialog: try await runInHithera("add_gathering_point", gatheringParameters(place, meetTime)))
  }
}

struct SetGatheringTimeIntent: AppIntent {
  static let title: LocalizedStringResource = "Set the gathering time"
  static let description = IntentDescription("Sets the time for the current or next gathering point.")
  static let openAppWhenRun = true

  @Parameter(title: "Gathering time", requestValueDialog: "What time should everyone gather?")
  var meetTime: Date

  static var parameterSummary: some ParameterSummary {
    Summary("Set the gathering time to \(\.$meetTime)")
  }

  func perform() async throws -> some ProvidesDialog {
    .result(dialog: try await runInHithera("set_gathering_time", ["meetAtMs": meetTime.timeIntervalSince1970 * 1000]))
  }
}

struct StartJourneyIntent: AppIntent {
  static let title: LocalizedStringResource = "Start the journey"
  static let description = IntentDescription("Starts heading to the next gathering point. Members ask the leader to start.")
  static let openAppWhenRun = true

  func perform() async throws -> some ProvidesDialog {
    .result(dialog: try await runInHithera("start_journey"))
  }
}

struct StopJourneyIntent: AppIntent {
  static let title: LocalizedStringResource = "End the journey"
  static let description = IntentDescription("Ends the team's current journey.")
  static let openAppWhenRun = true

  func perform() async throws -> some ProvidesDialog {
    try await requestConfirmation(result: .result(dialog: "End the journey for your team?"))
    return .result(dialog: try await runInHithera("stop_journey"))
  }
}

struct SendQuickCommandIntent: AppIntent {
  static let title: LocalizedStringResource = "Send a quick command"
  static let description = IntentDescription("Sends one of Hithera's quick commands to your team.")
  static let openAppWhenRun = true

  @Parameter(title: "Quick command", requestValueDialog: "Which quick command?")
  var command: HitherQuickCommand

  static var parameterSummary: some ParameterSummary {
    Summary("Send \(\.$command) to the team")
  }

  func perform() async throws -> some ProvidesDialog {
    .result(dialog: try await runInHithera("send_quick_command", ["command": command.rawValue]))
  }
}
