/**
 * Free, open map links — no Google Maps API and no geocoding service.
 */
export interface MapLinks {
  geoUri: string;
  osmUrl: string;
}

export function buildMapLinks(lat: number, lng: number): MapLinks {
  const latStr = lat.toFixed(6);
  const lngStr = lng.toFixed(6);
  return {
    geoUri: `geo:${latStr},${lngStr}?q=${latStr},${lngStr}`,
    osmUrl: `https://www.openstreetmap.org/?mlat=${latStr}&mlon=${lngStr}#map=16/${latStr}/${lngStr}`,
  };
}
