import ActivityKit
import CoreText
import SwiftUI
import WidgetKit

private typealias Presentation = HitherGroupAttributes.ContentState.Presentation
private typealias Face = HitherGroupAttributes.ContentState.Face

@main
struct HitherWidgetBundle: WidgetBundle {
  var body: some Widget {
    HitherLiveActivityWidget()
  }
}

struct HitherLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: HitherGroupAttributes.self) { context in
      let presentation = context.state.presentation(groupName: context.attributes.groupName)
      LiveActivityCard(presentation: presentation, expanded: false)
        .widgetURL(presentation.url)
        .activityBackgroundTint(ActivityPalette.cardTint)
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      let presentation = context.state.presentation(groupName: context.attributes.groupName)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.bottom) {
          LiveActivityCard(presentation: presentation, expanded: true)
        }
      } compactLeading: {
        StopBadge(presentation: presentation, size: 24, showsCheck: presentation.showsArrivedCheck)
      } compactTrailing: {
        if presentation.phase == .allArrived {
          Image(systemName: "checkmark")
            .font(.system(size: 15, weight: .bold))
            .foregroundStyle(presentation.displayColor)
        } else if let target = presentation.countdownTarget {
          let now = Date()
          if target > now {
            Text(timerInterval: now...target, countsDown: true)
              .monospacedDigit()
              .font(ActivityTypography.number(18))
              .foregroundStyle(presentation.displayColor)
              .lineLimit(1)
              .minimumScaleFactor(0.55)
              .frame(maxWidth: 52, alignment: .trailing)
          } else {
            Text("0:00")
              .monospacedDigit()
              .font(ActivityTypography.number(18))
              .foregroundStyle(presentation.displayColor)
              .lineLimit(1)
              .minimumScaleFactor(0.55)
              .frame(maxWidth: 52, alignment: .trailing)
          }
        } else {
          Text(presentation.compactLabel)
            .font(ActivityTypography.number(20))
            .foregroundStyle(presentation.displayColor)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
        }
      } minimal: {
        MinimalActivity(presentation: presentation)
      }
      .keylineTint(presentation.accent)
      .widgetURL(presentation.url)
    }
  }
}

private struct LiveActivityCard: View {
  let presentation: Presentation
  var expanded: Bool
  @Environment(\.isLuminanceReduced) private var reducedLuminance

  var body: some View {
    let color = presentation.displayColor
    let outline: Color = expanded ? .black : ActivityPalette.cardTint
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .center, spacing: 8) {
        VStack(alignment: .leading, spacing: 6) {
          HStack(spacing: 6) {
            if expanded {
              StopBadge(presentation: presentation, size: 22, showsCheck: presentation.showsArrivedCheck)
            } else {
              Image(systemName: "mappin.circle.fill")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(color)
                .frame(width: 18, height: 18)
                .accessibilityHidden(true)
            }
            Text(presentation.title)
              .font(.system(size: 17, weight: .bold))
              .lineLimit(1)
          }
          if !presentation.memberFaces.isEmpty {
            MemberFacesRow(presentation: presentation, outline: outline, reducedLuminance: reducedLuminance)
          } else if !presentation.detailLine.isEmpty {
            Text(presentation.detailLine)
              .font(.system(size: 13, weight: .medium).monospacedDigit())
              .foregroundStyle(ActivityPalette.secondaryText)
              .lineLimit(1)
              .minimumScaleFactor(0.8)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        Headline(presentation: presentation, color: color)
      }
      switch presentation.phase {
      case .enRoute, .late:
        RouteTrack(presentation: presentation, outline: outline)
      case .meetCountdown, .arrivedWaiting, .allArrived:
        EmptyView()
      }
    }
    .foregroundStyle(Color.white)
    .padding(.horizontal, expanded ? 4 : 14)
    .padding(.vertical, expanded ? 2 : 12)
    .frame(maxWidth: .infinity, minHeight: expanded ? nil : 84)
    .accessibilityElement(children: .combine)
  }
}

private struct MemberFacesRow: View {
  let presentation: Presentation
  let outline: Color
  let reducedLuminance: Bool

  var body: some View {
    HStack(spacing: -8) {
      ForEach(Array(presentation.memberFaces.enumerated()), id: \.offset) { index, face in
        ZStack {
          Circle().fill(outline)
          AvatarBadge(face: face, size: 24)
            .overlay(Circle().strokeBorder(face.arrived ? presentation.accent : .clear, lineWidth: 1.5))
            .opacity(face.arrived ? 1 : reducedLuminance ? 0.55 : 0.36)
        }
        .frame(width: 24, height: 24)
        .overlay(Circle().stroke(outline, lineWidth: 2))
        .zIndex(Double(presentation.memberFaces.count - index))
      }
      if presentation.overflowMemberCount > 0 {
        Text("+\(presentation.overflowMemberCount)")
          .font(.system(size: 11, weight: .bold).monospacedDigit())
          .foregroundStyle(Color.white.opacity(0.9))
          .padding(.leading, 10)
          .padding(.trailing, 7)
          .frame(height: 24)
          .background(
            ZStack {
              Capsule().fill(outline)
              Capsule().fill(Color.white.opacity(0.18))
            }
          )
          .overlay(Capsule().stroke(outline, lineWidth: 2))
          .zIndex(0)
      }
    }
    .accessibilityLabel(
      Text(
        presentation.english
          ? "\(presentation.countLabel) arrived"
          : "\(presentation.countLabel) 已到"
      )
    )
  }
}

private struct Headline: View {
  let presentation: Presentation
  let color: Color

  var body: some View {
    VStack(alignment: .trailing, spacing: 1) {
      if let reminder = presentation.reminderCaption {
        Text(reminder)
          .font(.system(size: 11, weight: .semibold))
          .foregroundStyle(ActivityPalette.secondaryText)
          .lineLimit(1)
      }
      HStack(alignment: .firstTextBaseline, spacing: 2) {
        switch presentation.phase {
        case .meetCountdown:
          if let target = presentation.countdownTarget {
            let now = Date()
            if target > now {
              Text(timerInterval: now...target, countsDown: true)
                .font(ActivityTypography.number(34).monospacedDigit())
            } else {
              Text("0:00")
                .font(ActivityTypography.number(34).monospacedDigit())
            }
          } else {
            Text("–").font(ActivityTypography.number(34))
          }
        case .enRoute, .late:
          if let target = presentation.countdownTarget {
            let now = Date()
            if target > now {
              Text(timerInterval: now...target, countsDown: true)
                .font(ActivityTypography.number(34).monospacedDigit())
            } else {
              Text(presentation.durationText)
                .font(ActivityTypography.number(32))
            }
          } else if presentation.etaMinutes != nil {
            Text(presentation.durationText)
              .font(ActivityTypography.number(32))
          } else {
            Text("–").font(ActivityTypography.number(40))
          }
        case .arrivedWaiting:
          Text(presentation.countLabel).font(ActivityTypography.number(40))
        case .allArrived:
          Image(systemName: "checkmark")
            .font(.system(size: 29, weight: .semibold))
            .accessibilityLabel(Text(presentation.english ? "Everyone arrived" : "全員到齊"))
        }
      }
      .foregroundStyle(color)
      .lineLimit(1)
      .minimumScaleFactor(0.6)
    }
    .layoutPriority(1)
  }
}

private struct RouteTrack: View {
  let presentation: Presentation
  let outline: Color
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    GeometryReader { geometry in
      let radius: CGFloat = 12
      let width = geometry.size.width
      let avatarX = radius + max(0, width - radius * 2) * presentation.progress
      ZStack(alignment: .leading) {
        Capsule()
          .fill(Color.white.opacity(0.22))
          .frame(width: width, height: 4)
        Capsule()
          .fill(presentation.accent)
          .frame(width: avatarX, height: 4)
        Circle()
          .fill(Color.white.opacity(0.7))
          .frame(width: 8, height: 8)
          .position(x: width - 4, y: 13)
        AvatarBadge(face: presentation.selfFace, size: 24)
          .background(Circle().stroke(outline, lineWidth: 4))
          .position(x: avatarX, y: 13)
      }
      .animation(reduceMotion ? nil : .easeInOut(duration: 0.6), value: presentation.progress)
    }
    .frame(height: 26)
    .accessibilityLabel(Text(presentation.english ? "Route progress" : "路程進度"))
    .accessibilityValue(Text(presentation.progress.formatted(.percent.precision(.fractionLength(0)))))
  }
}

private struct StopBadge: View {
  let presentation: Presentation
  let size: CGFloat
  var showsCheck = false

  var body: some View {
    ZStack {
      Circle().fill(Color(hex: presentation.dayColorHex) ?? Color(rgb: 0xA35FC9))
      if showsCheck {
        Image(systemName: "checkmark")
          .font(.system(size: 13, weight: .bold))
          .foregroundStyle(.white)
      } else {
        Text(presentation.icon)
          .font(.system(size: 13))
      }
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

private struct AvatarBadge: View {
  let face: Face?
  let size: CGFloat

  var body: some View {
    ZStack {
      Circle().fill(Color(hex: face?.colorHex) ?? Color(rgb: 0xDCE5EF))
      if let emoji = face?.emoji, !emoji.isEmpty {
        Text(emoji).font(.system(size: size == 24 ? 14 : 15))
      } else {
        Image(systemName: "person.fill")
          .font(.system(size: 11, weight: .medium))
          .foregroundStyle(Color(rgb: 0x34445A))
      }
    }
    .frame(width: size, height: size)
  }
}

private struct MinimalActivity: View {
  let presentation: Presentation

  var body: some View {
    GeometryReader { geometry in
      let size = min(37, geometry.size.width, geometry.size.height)
      let narrow = size < 32
      let label = presentation.phase == .arrivedWaiting
        ? narrow ? presentation.arrived.formatted() : presentation.countLabel
        : presentation.minimalLabel
      let progress: Double = presentation.phase == .allArrived || presentation.phase == .meetCountdown ? 1
        : presentation.isTraveling ? presentation.progress : presentation.arrivalRatio
      ZStack {
        Circle().strokeBorder(.white.opacity(0.18), lineWidth: 3)
        Circle()
          .inset(by: 1.5)
          .trim(from: 0, to: progress)
          .stroke(presentation.displayColor, style: StrokeStyle(lineWidth: 3, lineCap: .round))
          .rotationEffect(.degrees(-90))
        if presentation.phase == .allArrived {
          Image(systemName: "checkmark")
            .font(.system(size: narrow ? 11 : 14, weight: .bold))
        } else if presentation.phase == .meetCountdown, let target = presentation.countdownTarget {
          let now = Date()
          if target > now {
            Text(timerInterval: now...target, countsDown: true)
              .monospacedDigit()
              .font(ActivityTypography.number(narrow ? 10 : 12))
              .lineLimit(1)
              .minimumScaleFactor(0.45)
              .padding(.horizontal, 4)
          } else {
            Text("0:00")
              .monospacedDigit()
              .font(ActivityTypography.number(narrow ? 10 : 12))
              .lineLimit(1)
              .minimumScaleFactor(0.45)
              .padding(.horizontal, 4)
          }
        } else {
          Text(label)
            .font(ActivityTypography.number(narrow ? 11 : 14))
            .lineLimit(1)
            .minimumScaleFactor(0.55)
            .padding(.horizontal, 5)
        }
      }
      .foregroundStyle(.white)
      .frame(width: size, height: size)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .frame(idealWidth: 37, idealHeight: 37)
  }
}

private enum ActivityPalette {
  static let cardTint = Color(rgb: 0x2C2C2E)
  static let secondaryText = Color.white.opacity(0.65)
}

private enum ActivityTypography {
  private static let numberFont: String? = {
    guard let url = Bundle.main.url(forResource: "BarlowCondensed-ExtraBoldItalic", withExtension: "ttf") else {
      return nil
    }
    CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
    return "BarlowCondensed-ExtraBoldItalic"
  }()

  static func number(_ size: CGFloat) -> Font {
    if let numberFont { return .custom(numberFont, size: size, relativeTo: .title) }
    return .system(size: size, weight: .heavy).width(.condensed).italic()
  }
}

private enum ActivityClock {
  static func format24h(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.timeZone = .current
    formatter.dateFormat = "HH:mm"
    return formatter.string(from: date)
  }
}

private extension Presentation {
  var accent: Color { Color(hex: accentHex) ?? Color(rgb: 0x4C6FFF) }
  var url: URL? {
    URL(string: phase == .arrivedWaiting ? "hither://live-activity/team" : "hither://live-activity/journey")
  }

  /// Always uses the active theme accent so Live Activity color never shifts mid-trip.
  var displayColor: Color { accent }

  var reminderCaption: String? {
    switch phase {
    case .meetCountdown:
      return english ? "Departing soon" : "即將出發"
    case .late:
      return meetTime != nil ? (english ? "May be late" : "可能遲到") : nil
    case .enRoute:
      guard let meetTime else { return nil }
      let clock = ActivityClock.format24h(meetTime)
      return english ? "Meet \(clock)" : "\(clock) 集合"
    case .arrivedWaiting, .allArrived:
      return nil
    }
  }

  var detailLine: String {
    switch phase {
    case .meetCountdown:
      guard let meetTime else { return "" }
      let time = ActivityClock.format24h(meetTime)
      return english ? "Meet \(time)" : "\(time) 集合"
    case .enRoute, .late:
      return progress.formatted(.percent.precision(.fractionLength(0)))
    case .arrivedWaiting, .allArrived:
      return ""
    }
  }
}

private extension Color {
  init(rgb: UInt64, brightness: Double = 1) {
    self.init(
      red: Double((rgb >> 16) & 0xFF) / 255 * brightness,
      green: Double((rgb >> 8) & 0xFF) / 255 * brightness,
      blue: Double(rgb & 0xFF) / 255 * brightness
    )
  }

  init?(hex: String?, brightness: Double = 1) {
    guard let raw = hex else { return nil }
    let value = raw.hasPrefix("#") ? String(raw.dropFirst()) : raw
    guard value.count == 6, let rgb = UInt64(value, radix: 16) else { return nil }
    self.init(rgb: rgb, brightness: brightness)
  }
}
