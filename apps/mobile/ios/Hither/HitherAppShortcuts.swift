internal import AppIntents

struct HitherAppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: SetGatheringPointIntent(),
      phrases: ["Set the gathering point in \(.applicationName)", "Set a \(.applicationName) gathering point"],
      shortTitle: "Set gathering point",
      systemImageName: "mappin.and.ellipse"
    )
    AppShortcut(
      intent: AddGatheringPointIntent(),
      phrases: ["Add a gathering point in \(.applicationName)", "Add a stop in \(.applicationName)"],
      shortTitle: "Add gathering point",
      systemImageName: "plus.circle"
    )
    AppShortcut(
      intent: SetGatheringTimeIntent(),
      phrases: ["Set the gathering time in \(.applicationName)", "Set the \(.applicationName) gathering time"],
      shortTitle: "Set gathering time",
      systemImageName: "clock"
    )
    AppShortcut(
      intent: StartJourneyIntent(),
      phrases: ["Start the journey in \(.applicationName)", "Start \(.applicationName)"],
      shortTitle: "Start journey",
      systemImageName: "figure.walk"
    )
    AppShortcut(
      intent: StopJourneyIntent(),
      phrases: ["End the journey in \(.applicationName)", "Stop \(.applicationName)"],
      shortTitle: "End journey",
      systemImageName: "stop.circle"
    )
    AppShortcut(
      intent: SendQuickCommandIntent(),
      phrases: ["Send \(\.$command) in \(.applicationName)", "Send a quick command in \(.applicationName)"],
      shortTitle: "Send quick command",
      systemImageName: "megaphone"
    )
    AppShortcut(
      intent: SearchPlacesIntent(),
      phrases: ["Search places in \(.applicationName)", "Find a place in \(.applicationName)"],
      shortTitle: "Search places",
      systemImageName: "magnifyingglass"
    )
  }
}
