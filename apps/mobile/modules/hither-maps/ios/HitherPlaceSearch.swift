import Contacts
import MapKit

public struct HitherPlace: Codable, Hashable, Sendable {
  public let name: String
  public let address: String
  public let latitude: Double
  public let longitude: Double

  public init(name: String, address: String, latitude: Double, longitude: Double) {
    self.name = name
    self.address = address
    self.latitude = latitude
    self.longitude = longitude
  }
}

public enum HitherPlaceSearch {
  public static func places(matching query: String, region: MKCoordinateRegion?) async throws -> [HitherPlace] {
    let request = MKLocalSearch.Request()
    request.naturalLanguageQuery = query
    if let region { request.region = region }
    return try await MKLocalSearch(request: request).start().mapItems.map { item in
      let coordinate = item.placemark.coordinate
      return HitherPlace(
        name: item.name ?? item.placemark.name ?? query,
        address: address(for: item.placemark),
        latitude: coordinate.latitude,
        longitude: coordinate.longitude
      )
    }
  }

  private static func address(for placemark: MKPlacemark) -> String {
    if let postal = placemark.postalAddress {
      return CNPostalAddressFormatter.string(from: postal, style: .mailingAddress).replacingOccurrences(of: "\n", with: ", ")
    }
    return placemark.title ?? ""
  }
}
