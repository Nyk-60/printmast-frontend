// Carrier code → display name/logo, shared by every view that shows a
// shipping carrier (Orders, Print Center Orders, Shipping Stats).
export const CARRIER_META = {
  stamps_com:     { name: 'USPS',  logo: '/carriers/usps.png' },
  usps:           { name: 'USPS',  logo: '/carriers/usps.png' },
  endicia:        { name: 'USPS',  logo: '/carriers/usps.png' },
  ups:            { name: 'UPS',   logo: '/carriers/ups.png' },
  ups_walleted:   { name: 'UPS',   logo: '/carriers/ups.png' },
  fedex:          { name: 'FedEx', logo: '/carriers/fedex.png' },
  fedex_walleted: { name: 'FedEx', logo: '/carriers/fedex.png' },
  dhl_express:    { name: 'DHL',   logo: '/carriers/dhl.png' },
}

export function carrierMeta(code) {
  return CARRIER_META[(code || '').toLowerCase()] || null
}
