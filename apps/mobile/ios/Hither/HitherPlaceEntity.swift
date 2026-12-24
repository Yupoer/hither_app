internal import AppIntents
internal import CoreLocation
internal import Foundation
internal import HitherMaps
internal import MapKit

struct HitherPlaceEntity: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Place"
  static let defaultQuery = HitherPlaceQuery()

  let place: HitherPlace

  var id: String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    return String(decoding: (try? encoder.encode(place)) ?? Data(), as: UTF8.self)
  }

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(place.name)", subtitle: "\(place.address)")
  }

  var parameters: [String: Any] {
    [
      "name": place.name,
      "address": place.address,
      "coordinates": ["latitude": place.latitude, "longitude": place.longitude],
    ]
  }
}

struct HitherPlaceQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [HitherPlaceEntity] {
    identifiers.compactMap { id in
      (try? JSONDecoder().decode(HitherPlace.self, from: Data(id.utf8))).map(HitherPlaceEntity.init)
    }
  }

  func entities(matching string: String) async throws -> [HitherPlaceEntity] {
    do {
      return try await HitherPlaceSearch.places(matching: string, region: nearbyRegion()).map(HitherPlaceEntity.init)
    } catch let error as MKError where error.code == .placemarkNotFound {
      return []
    }
  }

  func suggestedEntities() async throws -> [HitherPlaceEntity] { [] }

  private func nearbyRegion() -> MKCoordinateRegion? {
    CLLocationManager().location.map {
      MKCoordinateRegion(center: $0.coordinate, latitudinalMeters: 50_000, longitudinalMeters: 50_000)
    }
  }
}
