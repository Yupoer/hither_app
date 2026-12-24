internal import AppIntents
internal import CoreLocation
internal import Foundation
internal import GeoToolbox
internal import HitherMaps
internal import MapKit

@available(iOS 27.0, *)
@AppEnum(schema: .maps.transportType)
enum HitherTransportType: String {
  case automobile
  case walking
  case transit
  case cycling

  static let caseDisplayRepresentations: [HitherTransportType: DisplayRepresentation] = [
    .automobile: "Drive",
    .walking: "Walk",
    .transit: "Transit",
    .cycling: "Cycle",
  ]
}

@available(iOS 27.0, *)
@AppEnum(schema: .maps.navigationPreferences)
enum HitherNavigationPreference: String {
  case none

  static let caseDisplayRepresentations: [HitherNavigationPreference: DisplayRepresentation] = [.none: "No preference"]
}

@available(iOS 27.0, *)
@AppEnum(schema: .maps.operatingStatus)
enum HitherOperatingStatus: String {
  case unknown

  static let caseDisplayRepresentations: [HitherOperatingStatus: DisplayRepresentation] = [.unknown: "Unknown"]
}

@available(iOS 27.0, *)
@AppEnum(schema: .maps.priceRange)
enum HitherPriceRange: String {
  case unknown

  static let caseDisplayRepresentations: [HitherPriceRange: DisplayRepresentation] = [.unknown: "Unknown"]
}

@available(iOS 27.0, *)
@AppEnum(schema: .maps.ratingDescriptor)
enum HitherRatingDescriptor: String {
  case percentage

  static let caseDisplayRepresentations: [HitherRatingDescriptor: DisplayRepresentation] = [.percentage: "Percentage"]
}

@available(iOS 27.0, *)
struct HitherPlaceRatingQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [HitherPlaceRating] { [] }
}

@available(iOS 27.0, *)
struct HitherOperatingTimeRangeQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [HitherOperatingTimeRange] { [] }
}

@available(iOS 27.0, *)
struct HitherOperatingHoursQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [HitherOperatingHours] { [] }
}

@available(iOS 27.0, *)
@AppEntity(schema: .maps.rating)
struct HitherPlaceRating {
  static let defaultQuery = HitherPlaceRatingQuery()
  let id: String
  var value: Double
  var descriptor: HitherRatingDescriptor
  var count: Int?
  var provider: String
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(provider)") }
}

@available(iOS 27.0, *)
@AppEntity(schema: .maps.operatingTimeRange)
struct HitherOperatingTimeRange {
  static let defaultQuery = HitherOperatingTimeRangeQuery()
  let id: String
  var startTime: DateComponents
  var endTime: DateComponents
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(id)") }
}

@available(iOS 27.0, *)
@AppEntity(schema: .maps.operatingHours)
struct HitherOperatingHours {
  static let defaultQuery = HitherOperatingHoursQuery()
  let id: String
  var monday: [HitherOperatingTimeRange]
  var tuesday: [HitherOperatingTimeRange]
  var wednesday: [HitherOperatingTimeRange]
  var thursday: [HitherOperatingTimeRange]
  var friday: [HitherOperatingTimeRange]
  var saturday: [HitherOperatingTimeRange]
  var sunday: [HitherOperatingTimeRange]
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(id)") }
}

@available(iOS 27.0, *)
@AppEntity(schema: .maps.place)
struct HitherNavigationPlace {
  static let defaultQuery = HitherNavigationPlaceQuery()
  let id: String
  var place: PlaceDescriptor
  var name: String?
  var categories: [String]
  var operatingStatus: HitherOperatingStatus?
  var operatingHours: HitherOperatingHours?
  var phoneNumber: String?
  var priceRange: HitherPriceRange?
  var ratings: [HitherPlaceRating]
  var amenities: [String]

  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name ?? "")") }

  init(_ entity: HitherPlaceEntity) {
    id = entity.id
    place = PlaceDescriptor(
      representations: [.coordinate(CLLocationCoordinate2D(latitude: entity.place.latitude, longitude: entity.place.longitude))],
      commonName: entity.place.name
    )
    name = entity.place.name
    categories = []
    ratings = []
    amenities = []
  }
}

@available(iOS 27.0, *)
struct HitherNavigationPlaceQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [HitherNavigationPlace] {
    try await HitherPlaceQuery().entities(for: identifiers).map(HitherNavigationPlace.init)
  }

  func entities(matching string: String) async throws -> [HitherNavigationPlace] {
    try await HitherPlaceQuery().entities(matching: string).map(HitherNavigationPlace.init)
  }

  func suggestedEntities() async throws -> [HitherNavigationPlace] { [] }
}

@available(iOS 27.0, *)
struct HitherPlaceValueQuery: IntentValueQuery {
  func values(for input: PlaceDescriptor) async throws -> [HitherNavigationPlace] {
    if let coordinate = input.coordinate {
      let place = HitherPlace(
        name: input.commonName ?? input.address ?? "",
        address: input.address ?? "",
        latitude: coordinate.latitude,
        longitude: coordinate.longitude
      )
      return [HitherNavigationPlace(HitherPlaceEntity(place: place))]
    }
    guard let text = input.commonName ?? input.address else { return [] }
    return try await HitherNavigationPlaceQuery().entities(matching: text)
  }
}

@available(iOS 27.0, *)
@AppEntity(schema: .maps.currentLocation)
struct HitherCurrentLocation: UniqueAppEntity {
  static let defaultQuery = UniqueAppEntityProvider<HitherCurrentLocation> { HitherCurrentLocation() }
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "Current location") }
}

@available(iOS 27.0, *)
@UnionValue
enum HitherNavigationLocation {
  case place(HitherNavigationPlace)
  case currentLocation(HitherCurrentLocation)
}

@available(iOS 27.0, *)
@AppEntity(schema: .maps.navigationSession)
struct HitherNavigationSession {
  static let defaultQuery = UniqueAppEntityProvider<HitherNavigationSession> { throw HitherIntentError.unconfirmed }
  let id: String
  var estimatedArrivalDate: Date
  var waypoints: [HitherNavigationLocation]
  var transportationType: HitherTransportType
  var preferences: [HitherNavigationPreference]
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(id)") }
}

@available(iOS 27.0, *)
@AppIntent(schema: .maps.startNavigation)
struct HitherStartNavigationIntent {
  static let openAppWhenRun = true

  var transportationType: HitherTransportType
  var origin: HitherNavigationLocation
  var destinations: [HitherNavigationLocation]
  var preferences: Set<HitherNavigationPreference>

  func perform() async throws -> some ReturnsValue<HitherNavigationSession?> & ProvidesDialog {
    guard case .place(let destination)? = destinations.first, let coordinate = destination.place.coordinate else {
      throw HitherIntentError.notDelivered
    }
    let dialog = try await runInHithera("start_journey", [
      "to": ["latitude": coordinate.latitude, "longitude": coordinate.longitude],
    ])
    return .result(value: nil, dialog: dialog)
  }
}
