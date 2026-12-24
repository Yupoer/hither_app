internal import AppIntents

enum HitherQuickCommand: String, AppEnum {
  case gather
  case findGathering = "find_gathering"
  case depart
  case rest
  case beCareful = "be_careful"
  case goLeft = "go_left"
  case goRight = "go_right"
  case stop
  case needRestroom = "need_restroom"
  case needBreak = "need_break"
  case needHelp = "need_help"

  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Quick command"
  static let caseDisplayRepresentations: [HitherQuickCommand: DisplayRepresentation] = [
    .gather: "Gather",
    .findGathering: "Find point",
    .depart: "Depart",
    .rest: "Rest",
    .beCareful: "Careful",
    .goLeft: "Go left",
    .goRight: "Go right",
    .stop: "Stop",
    .needRestroom: "Restroom",
    .needBreak: "Need a break",
    .needHelp: "Need help",
  ]
}
