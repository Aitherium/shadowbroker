import type { ActiveLayers } from '@/types/dashboard';
import { getDefaultActiveLayers } from '@/lib/layerPreferences';

export type RadialLayerDomainId =
  | 'air_space'
  | 'maritime_infra'
  | 'cyber_sigint'
  | 'hazards_intel'
  | 'civic_local';

export type RadialDomainId = RadialLayerDomainId | 'modules_tools';

export interface RadialDomainMeta {
  id: RadialDomainId;
  label: string;
  shortLabel: string;
  accent: string;
  description: string;
  shortcutKey: '1' | '2' | '3' | '4' | '5' | '6';
}

export interface RadialLayerEntry {
  key: keyof ActiveLayers;
  domain: RadialLayerDomainId;
  shortLabel: string;
  label: string;
  description: string;
  source: string;
  keywords: readonly string[];
}

export interface RadialModuleEntry {
  id: string;
  kind: 'panel' | 'action';
  panelId?: string;
  actionId?: 'settings' | 'legend';
  shortLabel: string;
  label: string;
  description: string;
  keywords: readonly string[];
  accent: string;
}

export type RadialPresetId = 'minimal' | 'cyber' | 'civic' | 'all_on' | 'reset';

export interface RadialPresetMeta {
  id: RadialPresetId;
  label: string;
  description: string;
  build: () => ActiveLayers;
}

export type RadialSearchMatch =
  | { kind: 'layer'; entry: RadialLayerEntry; accent: string }
  | { kind: 'module'; entry: RadialModuleEntry; accent: string };

/**
 * Six AitherOS concentric radial domains (palette matched to AitherDesktop radial_wheel.py).
 */
export const RADIAL_DOMAINS: readonly RadialDomainMeta[] = [
  {
    id: 'air_space',
    label: 'AIR & SPACE',
    shortLabel: 'AIR & SPACE',
    accent: '#06b6d4',
    description: 'Aviation transponders, orbital SGP4 tracks, SAR & satellite imagery',
    shortcutKey: '1',
  },
  {
    id: 'maritime_infra',
    label: 'MARITIME & INFRA',
    shortLabel: 'MARITIME',
    accent: '#3b82f6',
    description: 'AIS vessel traffic, subsea cables, power grid, rail & global infrastructure',
    shortcutKey: '2',
  },
  {
    id: 'cyber_sigint',
    label: 'CYBER & SIGINT',
    shortLabel: 'CYBER RF',
    accent: '#10b981',
    description: 'CISA KEV, C2 feeds, Shodan, IODA outages, SDR & RF telemetry',
    shortcutKey: '3',
  },
  {
    id: 'hazards_intel',
    label: 'HAZARDS & INTEL',
    shortLabel: 'HAZARDS',
    accent: '#f59e0b',
    description: 'Seismic, fires, severe weather, conflicts, GDELT & AI threat synthesis',
    shortcutKey: '4',
  },
  {
    id: 'civic_local',
    label: 'CIVIC & LOCAL',
    shortLabel: 'CIVIC',
    accent: '#8b5cf6',
    description: 'ALPR cameras, civic boundaries, representatives & digital twin town',
    shortcutKey: '5',
  },
  {
    id: 'modules_tools',
    label: 'MODULES & TOOLS',
    shortLabel: 'MODULES',
    accent: '#ec4899',
    description: 'Open workspace drawers, timeline replay, filters, settings & map key',
    shortcutKey: '6',
  },
] as const;

export const RADIAL_DOMAIN_BY_ID: Record<RadialDomainId, RadialDomainMeta> = {
  air_space: RADIAL_DOMAINS[0],
  maritime_infra: RADIAL_DOMAINS[1],
  cyber_sigint: RADIAL_DOMAINS[2],
  hazards_intel: RADIAL_DOMAINS[3],
  civic_local: RADIAL_DOMAINS[4],
  modules_tools: RADIAL_DOMAINS[5],
};

/**
 * Exhaustive mapping of EVERY boolean key in ActiveLayers across the 5 layer domains.
 * Compile-time checked by `Record<keyof ActiveLayers, RadialLayerEntry>`.
 */
export const RADIAL_LAYER_CATALOG: Record<keyof ActiveLayers, RadialLayerEntry> = {
  // ── 1. AIR & SPACE ────────────────────────────────────────────────────────
  flights: {
    key: 'flights',
    domain: 'air_space',
    shortLabel: 'FLIGHTS',
    label: 'Commercial Flights',
    description: 'Live commercial aviation transponders (adsb.lol)',
    source: 'adsb.lol',
    keywords: ['aircraft', 'airlines', 'adsb', 'aviation', 'commercial', 'planes'],
  },
  private: {
    key: 'private',
    domain: 'air_space',
    shortLabel: 'PRIVATE',
    label: 'Private Aircraft',
    description: 'General aviation & private piston/turboprop traffic',
    source: 'adsb.lol',
    keywords: ['ga', 'aviation', 'aircraft', 'private', 'adsb'],
  },
  jets: {
    key: 'jets',
    domain: 'air_space',
    shortLabel: 'JETS',
    label: 'Private Jets',
    description: 'Business jets & VIP charter transponders',
    source: 'adsb.lol',
    keywords: ['bizjet', 'vip', 'charter', 'aircraft', 'aviation'],
  },
  military: {
    key: 'military',
    domain: 'air_space',
    shortLabel: 'MILITARY',
    label: 'Military Flights',
    description: 'Active military airframes, tankers, ISR & fighters',
    source: 'adsb.lol',
    keywords: ['mil', 'airforce', 'fighter', 'tanker', 'recon', 'uav', 'defense'],
  },
  tracked: {
    key: 'tracked',
    domain: 'air_space',
    shortLabel: 'TRACKED',
    label: 'Tracked Aircraft',
    description: 'Watchlisted & notable VIP/POTUS fleet aircraft (Plane-Alert DB)',
    source: 'Plane-Alert DB',
    keywords: ['watchlist', 'potus', 'af1', 'alert', 'vip', 'plane-alert'],
  },
  gps_jamming: {
    key: 'gps_jamming',
    domain: 'air_space',
    shortLabel: 'GPS JAM',
    label: 'GPS Jamming',
    description: 'GNSS interference & degraded ADS-B NACp zones',
    source: 'ADS-B NACp',
    keywords: ['gnss', 'spoofing', 'ew', 'electronic warfare', 'interference', 'nacp'],
  },
  satellites: {
    key: 'satellites',
    domain: 'air_space',
    shortLabel: 'SATS',
    label: 'Satellites',
    description: 'Live orbital SGP4 tracks, ISR constellations & Starlink',
    source: 'CelesTrak SGP4',
    keywords: ['orbit', 'space', 'celestrak', 'sgp4', 'tle', 'starlink', 'iss'],
  },
  gibs_imagery: {
    key: 'gibs_imagery',
    domain: 'air_space',
    shortLabel: 'GIBS',
    label: 'GIBS Imagery',
    description: 'NASA GIBS daily satellite mosaic earth imagery',
    source: 'NASA GIBS',
    keywords: ['nasa', 'earth', 'tiles', 'satellite', 'imagery', 'modis'],
  },
  highres_satellite: {
    key: 'highres_satellite',
    domain: 'air_space',
    shortLabel: 'HI-RES',
    label: 'High-Res Satellite',
    description: 'Esri World Imagery high-resolution orbital basemap',
    source: 'Esri World Imagery',
    keywords: ['esri', 'basemap', 'imagery', 'satellite', 'aerial'],
  },
  sentinel_hub: {
    key: 'sentinel_hub',
    domain: 'air_space',
    shortLabel: 'SENTINEL',
    label: 'Sentinel Hub',
    description: 'Copernicus Sentinel-2 multispectral & NDVI passes',
    source: 'Copernicus CDSE',
    keywords: ['copernicus', 'cdse', 'ndvi', 'multispectral', 'infrared', 's2'],
  },
  viirs_nightlights: {
    key: 'viirs_nightlights',
    domain: 'air_space',
    shortLabel: 'NIGHTS',
    label: 'VIIRS Nightlights',
    description: 'NASA VIIRS nocturnal illumination & outage change detection',
    source: 'NASA GIBS',
    keywords: ['viirs', 'night', 'lights', 'blackout', 'nasa'],
  },
  day_night: {
    key: 'day_night',
    domain: 'air_space',
    shortLabel: 'SOLAR',
    label: 'Day/Night',
    description: 'Real-time solar terminator & twilight overlay',
    source: 'Solar Calc',
    keywords: ['terminator', 'sun', 'night', 'daylight', 'solar'],
  },
  sar: {
    key: 'sar',
    domain: 'air_space',
    shortLabel: 'SAR',
    label: 'SAR',
    description: 'Synthetic Aperture Radar passes & OPERA/EGMS change alerts',
    source: 'OPERA/EGMS · Sentinel-1',
    keywords: ['radar', 'sentinel-1', 'aoi', 'opera', 'egms', 'change'],
  },

  // ── 2. MARITIME & INFRA ───────────────────────────────────────────────────
  ships_military: {
    key: 'ships_military',
    domain: 'maritime_infra',
    shortLabel: 'NAVAL',
    label: 'Military Vessels',
    description: 'Naval warships, carriers & coast guard AIS tracks',
    source: 'AIS Stream',
    keywords: ['ships', 'navy', 'carrier', 'warship', 'maritime', 'ais', 'military'],
  },
  ships_cargo: {
    key: 'ships_cargo',
    domain: 'maritime_infra',
    shortLabel: 'CARGO',
    label: 'Cargo Ships',
    description: 'Global freighters, container vessels & crude tankers',
    source: 'AIS Stream',
    keywords: ['ships', 'tanker', 'freight', 'container', 'maritime', 'ais'],
  },
  ships_civilian: {
    key: 'ships_civilian',
    domain: 'maritime_infra',
    shortLabel: 'SHIPS',
    label: 'Civilian Ships',
    description: 'General maritime traffic, tugs & utility vessels',
    source: 'AIS Stream',
    keywords: ['vessels', 'maritime', 'ais', 'boats', 'civilian'],
  },
  ships_passenger: {
    key: 'ships_passenger',
    domain: 'maritime_infra',
    shortLabel: 'FERRIES',
    label: 'Passenger Ships',
    description: 'Cruise liners & passenger ferry routes',
    source: 'AIS Stream',
    keywords: ['ships', 'cruise', 'ferry', 'passenger', 'maritime'],
  },
  ships_tracked_yachts: {
    key: 'ships_tracked_yachts',
    domain: 'maritime_infra',
    shortLabel: 'YACHTS',
    label: 'Tracked Yachts',
    description: 'Watchlisted superyachts & notable hulls (Yacht-Alert DB)',
    source: 'Yacht-Alert DB',
    keywords: ['ships', 'superyacht', 'vip', 'watchlist', 'maritime'],
  },
  fishing_activity: {
    key: 'fishing_activity',
    domain: 'maritime_infra',
    shortLabel: 'FISHING',
    label: 'Fishing Activity',
    description: 'Commercial fishing fleets & dark-fleet loitering (GFW)',
    source: 'Global Fishing Watch',
    keywords: ['gfw', 'trawler', 'maritime', 'fleet', 'ocean'],
  },
  submarine_cables: {
    key: 'submarine_cables',
    domain: 'maritime_infra',
    shortLabel: 'CABLES',
    label: 'Submarine Cables',
    description: 'Undersea fiber-optic backbone routes & landing stations',
    source: 'TeleGeography',
    keywords: ['subsea', 'fiber', 'internet', 'backbone', 'ocean', 'infra'],
  },
  datacenters: {
    key: 'datacenters',
    domain: 'maritime_infra',
    shortLabel: 'DATA CTR',
    label: 'Datacenters',
    description: 'Global hyperscale & colocation data center facilities',
    source: 'DC Map',
    keywords: ['cloud', 'servers', 'colocation', 'hyperscale', 'infra'],
  },
  power_plants: {
    key: 'power_plants',
    domain: 'maritime_infra',
    shortLabel: 'POWER',
    label: 'Power Plants',
    description: 'Global generation facilities — nuclear, hydro, gas & coal',
    source: 'WRI',
    keywords: ['energy', 'grid', 'nuclear', 'electricity', 'generation', 'infra'],
  },
  military_bases: {
    key: 'military_bases',
    domain: 'maritime_infra',
    shortLabel: 'BASES',
    label: 'Military Bases',
    description: 'OSINT catalog of airfields, naval stations & installations',
    source: 'OSINT',
    keywords: ['defense', 'airbase', 'installation', 'fort', 'naval', 'infra'],
  },
  trains: {
    key: 'trains',
    domain: 'maritime_infra',
    shortLabel: 'TRAINS',
    label: 'Trains',
    description: 'Live passenger rail telemetry (Amtraker + DigiTraffic)',
    source: 'Amtraker + DigiTraffic',
    keywords: ['rail', 'amtrak', 'transit', 'locomotive', 'transport'],
  },
  cctv: {
    key: 'cctv',
    domain: 'maritime_infra',
    shortLabel: 'CCTV',
    label: 'CCTV',
    description: 'Public traffic cameras & live street-view camera mesh',
    source: 'CCTV Mesh',
    keywords: ['cameras', 'video', 'traffic', 'surveillance', 'feeds'],
  },
  scm_suppliers: {
    key: 'scm_suppliers',
    domain: 'maritime_infra',
    shortLabel: 'SUPPLY',
    label: 'SCM Suppliers',
    description: 'Tier 1/2 critical supply-chain nodes & disruption flags',
    source: 'Tier 1/2 overlay',
    keywords: ['logistics', 'manufacturing', 'semiconductor', 'supply chain', 'scm'],
  },
  road_corridor_trends: {
    key: 'road_corridor_trends',
    domain: 'maritime_infra',
    shortLabel: 'FREIGHT',
    label: 'Road Freight Trends',
    description: 'Copernicus S-2 highway logistics & convoy volume trends',
    source: 'Copernicus S-2',
    keywords: ['road', 'corridor', 'trucks', 'convoy', 'logistics', 'highway'],
  },

  // ── 3. CYBER & SIGINT ─────────────────────────────────────────────────────
  cyber_threats: {
    key: 'cyber_threats',
    domain: 'cyber_sigint',
    shortLabel: 'CYBER',
    label: 'Cyber Threats',
    description: 'Active exploited vulnerabilities & advisories (CISA KEV)',
    source: 'CISA KEV',
    keywords: ['cve', 'kev', 'cisa', 'exploit', 'infosec', 'vulnerability'],
  },
  malware_c2: {
    key: 'malware_c2',
    domain: 'cyber_sigint',
    shortLabel: 'C2 FEED',
    label: 'Malware C2',
    description: 'Geolocated botnet command & control nodes (abuse.ch)',
    source: 'abuse.ch',
    keywords: ['botnet', 'feodo', 'threatfox', 'malware', 'c2', 'infosec'],
  },
  shodan_overlay: {
    key: 'shodan_overlay',
    domain: 'cyber_sigint',
    shortLabel: 'SHODAN',
    label: 'Shodan Overlay',
    description: 'Operator Shodan search results plotted directly on the globe',
    source: 'Operator Search',
    keywords: ['ports', 'banners', 'iot', 'scada', 'recon', 'hosts'],
  },
  internet_outages: {
    key: 'internet_outages',
    domain: 'cyber_sigint',
    shortLabel: 'OUTAGES',
    label: 'Internet Outages',
    description: 'Regional BGP & connectivity blackouts (IODA + RIPE Atlas)',
    source: 'IODA + RIPE Atlas',
    keywords: ['bgp', 'blackout', 'ioda', 'ripe', 'network', 'connectivity'],
  },
  kiwisdr: {
    key: 'kiwisdr',
    domain: 'cyber_sigint',
    shortLabel: 'KIWISDR',
    label: 'KiwiSDR',
    description: 'Public HF/shortwave software-defined radio receivers',
    source: 'KiwiSDR.com',
    keywords: ['sdr', 'hf', 'radio', 'shortwave', 'sigint', 'spectrum'],
  },
  psk_reporter: {
    key: 'psk_reporter',
    domain: 'cyber_sigint',
    shortLabel: 'PSK RF',
    label: 'PSK Reporter',
    description: 'Live amateur digital-mode HF propagation spots',
    source: 'PSK Reporter',
    keywords: ['ham', 'ft8', 'radio', 'propagation', 'sigint', 'rf'],
  },
  satnogs: {
    key: 'satnogs',
    domain: 'cyber_sigint',
    shortLabel: 'SATNOGS',
    label: 'SatNOGS',
    description: 'Open satellite ground stations & active downlink captures',
    source: 'SatNOGS',
    keywords: ['ground station', 'downlink', 'telemetry', 'radio', 'sigint'],
  },
  tinygs: {
    key: 'tinygs',
    domain: 'cyber_sigint',
    shortLabel: 'TINYGS',
    label: 'TinyGS',
    description: 'TinyGS LoRa cubesat constellation & ground relays',
    source: 'TinyGS',
    keywords: ['lora', 'cubesat', 'satellite', 'rf', 'sigint'],
  },
  scanners: {
    key: 'scanners',
    domain: 'cyber_sigint',
    shortLabel: 'SCANNERS',
    label: 'Scanners',
    description: 'Live public safety & dispatch radio feeds (OpenMHz)',
    source: 'OpenMHz',
    keywords: ['police', 'fire', 'ems', 'dispatch', 'radio', 'openmhz', 'audio'],
  },
  sigint_meshtastic: {
    key: 'sigint_meshtastic',
    domain: 'cyber_sigint',
    shortLabel: 'MESH RF',
    label: 'Meshtastic',
    description: 'Off-grid LoRa mesh nodes reported via MQTT',
    source: 'LoRa MQTT',
    keywords: ['lora', 'mesh', 'mqtt', 'sigint', 'offgrid', 'radio'],
  },
  sigint_aprs: {
    key: 'sigint_aprs',
    domain: 'cyber_sigint',
    shortLabel: 'APRS',
    label: 'APRS',
    description: 'Amateur packet radio & JS8Call position beacons',
    source: 'APRS-IS / JS8',
    keywords: ['js8', 'js8call', 'ham', 'packet', 'beacon', 'sigint'],
  },
  telegram_osint: {
    key: 'telegram_osint',
    domain: 'cyber_sigint',
    shortLabel: 'TELEGRAM',
    label: 'Telegram OSINT',
    description: 'Geotagged real-time OSINT posts from public Telegram channels',
    source: 't.me public channels',
    keywords: ['osint', 'social', 'channels', 'intel', 'breaking', 't.me'],
  },

  // ── 4. HAZARDS & INTEL ────────────────────────────────────────────────────
  earthquakes: {
    key: 'earthquakes',
    domain: 'hazards_intel',
    shortLabel: 'QUAKES',
    label: 'Earthquakes',
    description: 'Global seismic events & magnitude rings (USGS)',
    source: 'USGS',
    keywords: ['seismic', 'quake', 'usgs', 'tremor', 'hazard'],
  },
  firms: {
    key: 'firms',
    domain: 'hazards_intel',
    shortLabel: 'FIRES',
    label: 'Fires',
    description: 'Thermal wildfire & strike hotspots (NASA FIRMS VIIRS)',
    source: 'NASA FIRMS VIIRS',
    keywords: ['wildfire', 'thermal', 'hotspot', 'viirs', 'burn', 'hazard'],
  },
  volcanoes: {
    key: 'volcanoes',
    domain: 'hazards_intel',
    shortLabel: 'VOLCANO',
    label: 'Volcanoes',
    description: 'Active volcanic centers & eruption history (Smithsonian GVP)',
    source: 'Smithsonian GVP',
    keywords: ['eruption', 'ash', 'magma', 'seismic', 'hazard'],
  },
  weather_alerts: {
    key: 'weather_alerts',
    domain: 'hazards_intel',
    shortLabel: 'WEATHER',
    label: 'Weather Alerts',
    description: 'Severe storm, tornado & flood polygons (NOAA/NWS)',
    source: 'NOAA/NWS',
    keywords: ['storm', 'noaa', 'nws', 'hurricane', 'tornado', 'flood'],
  },
  air_quality: {
    key: 'air_quality',
    domain: 'hazards_intel',
    shortLabel: 'AQI',
    label: 'Air Quality',
    description: 'PM2.5 & atmospheric particulate sensors (OpenAQ)',
    source: 'OpenAQ',
    keywords: ['pm25', 'smoke', 'pollution', 'openaq', 'atmosphere'],
  },
  ukraine_alerts: {
    key: 'ukraine_alerts',
    domain: 'hazards_intel',
    shortLabel: 'UA ALERT',
    label: 'Ukraine Alerts',
    description: 'Live air-raid & missile alert oblasts (alerts.in.ua)',
    source: 'alerts.in.ua',
    keywords: ['siren', 'missile', 'air raid', 'conflict', 'ukraine'],
  },
  ukraine_frontline: {
    key: 'ukraine_frontline',
    domain: 'hazards_intel',
    shortLabel: 'FRONT',
    label: 'Ukraine Frontline',
    description: 'Active line-of-contact zones (DeepStateMap)',
    source: 'DeepStateMap',
    keywords: ['deepstate', 'conflict', 'war', 'frontline', 'ukraine'],
  },
  global_incidents: {
    key: 'global_incidents',
    domain: 'hazards_intel',
    shortLabel: 'GDELT',
    label: 'Global Incidents',
    description: 'Geolocated conflict & crisis events (GDELT / LiveUAmap)',
    source: 'GDELT',
    keywords: ['crisis', 'events', 'news', 'liveuamap', 'conflict', 'incidents'],
  },
  crowdthreat: {
    key: 'crowdthreat',
    domain: 'hazards_intel',
    shortLabel: 'CROWD',
    label: 'CrowdThreat',
    description: 'Crowdsourced street-level security & threat reports',
    source: 'CrowdThreat',
    keywords: ['crowdsourced', 'security', 'incident', 'alerts', 'local'],
  },
  correlations: {
    key: 'correlations',
    domain: 'hazards_intel',
    shortLabel: 'CORREL',
    label: 'Correlations',
    description: 'Cross-layer anomaly clusters (RF + military + infra cascades)',
    source: 'Cross-Layer Analysis',
    keywords: ['anomaly', 'fusion', 'cluster', 'buildup', 'cascade', 'intel'],
  },
  contradictions: {
    key: 'contradictions',
    domain: 'hazards_intel',
    shortLabel: 'CONTRAD',
    label: 'Contradictions',
    description: 'Narrative divergence & media blindspot intelligence',
    source: 'Narrative Intelligence',
    keywords: ['disinfo', 'fimi', 'narrative', 'media', 'blindspot', 'intel'],
  },
  gt_risk: {
    key: 'gt_risk',
    domain: 'hazards_intel',
    shortLabel: 'GT RISK',
    label: 'Derived OSINT (Strategic Risk)',
    description: 'Bayesian regional escalation & contagion risk heatmap',
    source: 'GT Risk Engine',
    keywords: ['heatmap', 'escalation', 'bayesian', 'risk', 'strategic', 'osint'],
  },
  ai_intel: {
    key: 'ai_intel',
    domain: 'hazards_intel',
    shortLabel: 'AI INTEL',
    label: 'AI Intel',
    description: 'AI agent analysis zones & autonomous watchdog markers',
    source: 'AI Agent',
    keywords: ['agent', 'llm', 'watchdog', 'synthesis', 'analysis'],
  },
  uap_sightings: {
    key: 'uap_sightings',
    domain: 'hazards_intel',
    shortLabel: 'UAP',
    label: 'UAP Sightings',
    description: 'Reported unidentified aerial phenomena (NUFORC)',
    source: 'NUFORC',
    keywords: ['ufo', 'nuforc', 'aerial', 'sightings', 'anomalous'],
  },
  wastewater: {
    key: 'wastewater',
    domain: 'hazards_intel',
    shortLabel: 'BIO SCAN',
    label: 'Wastewater',
    description: 'Pathogen concentration & biosurveillance alerts (WastewaterSCAN)',
    source: 'WastewaterSCAN',
    keywords: ['biosurveillance', 'pathogen', 'health', 'disease', 'epidemic'],
  },

  // ── 5. CIVIC & LOCAL ──────────────────────────────────────────────────────
  civic_alpr: {
    key: 'civic_alpr',
    domain: 'civic_local',
    shortLabel: 'ALPR',
    label: 'License-plate readers (ALPR)',
    description: 'Automated license-plate reader camera nodes (OSM/DeFlock)',
    source: 'AitherOS Civic · DeFlock',
    keywords: ['flock', 'deflock', 'cameras', 'privacy', 'surveillance', 'plates'],
  },
  civic_datacenters: {
    key: 'civic_datacenters',
    domain: 'civic_local',
    shortLabel: 'CIVIC DC',
    label: 'Data centers (civic cache)',
    description: 'Area-scoped local data center permits & OSM nodes',
    source: 'AitherOS Civic · OSM',
    keywords: ['datacenter', 'local', 'osm', 'zoning', 'civic'],
  },
  civic_projects: {
    key: 'civic_projects',
    domain: 'civic_local',
    shortLabel: 'PROJECTS',
    label: 'Federal construction projects',
    description: 'USAspending.gov infrastructure & federal awards in view',
    source: 'USAspending.gov',
    keywords: ['contracts', 'spending', 'construction', 'federal', 'grants'],
  },
  civic_representatives: {
    key: 'civic_representatives',
    domain: 'civic_local',
    shortLabel: 'REPS',
    label: 'Who represents here',
    description: 'Click map to inspect federal, state & local officials',
    source: 'AitherOS Civic · CC0',
    keywords: ['officials', 'elections', 'politicians', 'legislators', 'government'],
  },
  civic_congressional: {
    key: 'civic_congressional',
    domain: 'civic_local',
    shortLabel: 'CONGRESS',
    label: 'Congressional districts',
    description: 'U.S. House congressional district polygons (TIGERweb)',
    source: 'Census TIGERweb',
    keywords: ['districts', 'elections', 'federal', 'house', 'boundaries'],
  },
  civic_state_senate: {
    key: 'civic_state_senate',
    domain: 'civic_local',
    shortLabel: 'SENATE',
    label: 'State senate districts',
    description: 'Upper state legislative chamber boundaries (TIGERweb)',
    source: 'Census TIGERweb',
    keywords: ['districts', 'state', 'legislature', 'senate', 'boundaries'],
  },
  civic_state_house: {
    key: 'civic_state_house',
    domain: 'civic_local',
    shortLabel: 'HOUSE',
    label: 'State house districts',
    description: 'Lower state legislative chamber boundaries (TIGERweb)',
    source: 'Census TIGERweb',
    keywords: ['districts', 'state', 'assembly', 'legislature', 'boundaries'],
  },
  civic_school_districts: {
    key: 'civic_school_districts',
    domain: 'civic_local',
    shortLabel: 'SCHOOLS',
    label: 'School districts',
    description: 'Unified, elementary & secondary school district boundaries',
    source: 'Census TIGERweb',
    keywords: ['education', 'districts', 'schools', 'boundaries', 'local'],
  },
  civic_counties: {
    key: 'civic_counties',
    domain: 'civic_local',
    shortLabel: 'COUNTIES',
    label: 'Counties',
    description: 'County & parish administrative lines (TIGERweb)',
    source: 'Census TIGERweb',
    keywords: ['county', 'parish', 'jurisdiction', 'boundaries', 'local'],
  },
  civic_places: {
    key: 'civic_places',
    domain: 'civic_local',
    shortLabel: 'CITIES',
    label: 'Cities & towns',
    description: 'Incorporated municipalities & Census places',
    source: 'Census TIGERweb',
    keywords: ['municipal', 'towns', 'cities', 'boundaries', 'local'],
  },
  twin_town: {
    key: 'twin_town',
    domain: 'civic_local',
    shortLabel: 'TWIN TWN',
    label: 'Digital Twin Town',
    description: 'AitherOS Civic simulated neighborhood & resident layer',
    source: 'AitherOS Civic',
    keywords: ['simulation', 'residents', 'digital twin', 'town', 'civic'],
  },
  twin_town_news: {
    key: 'twin_town_news',
    domain: 'civic_local',
    shortLabel: 'TWN NEWS',
    label: 'Town news',
    description: 'Digital Twin Town local happenings & dispatches',
    source: 'AitherOS Civic',
    keywords: ['news', 'local', 'dispatches', 'twin town', 'civic'],
  },
  aither_twins_spaces: {
    key: 'aither_twins_spaces',
    domain: 'civic_local',
    shortLabel: 'TWINS',
    label: 'Aither Twins & Spaces',
    description: 'Live Constellation Digital Agent Twins & Spaces on Earth with DarkMatter 3D entry',
    source: 'AitherOS · Live SSE',
    keywords: ['aither', 'twins', 'spaces', 'darkmatter', 'town', 'agents', 'constellation', 'worlds'],
  },
  aither_owner_private_worlds: {
    key: 'aither_owner_private_worlds',
    domain: 'civic_local',
    shortLabel: 'PRIVATE',
    label: 'My Private & Family Worlds',
    description: 'Authenticated owner-only Private Workspaces, Family Spaces & Hearth twins on Earth',
    source: 'AitherOS · Owner Auth',
    keywords: ['private', 'family', 'hearth', 'workspaces', 'owner', 'worlds', 'aither'],
  },
  aither_netindex: {
    key: 'aither_netindex',
    domain: 'civic_local',
    shortLabel: 'INDEX',
    label: 'AitherNet Index Places',
    description: 'Geo-located curated worlds, gates, rooms, and spaces from index.aitherium.com',
    source: 'index.aitherium.com',
    keywords: ['index', 'netindex', 'aither', 'gates', 'directory', 'a30', 'catalog'],
  },
};

export const RADIAL_LAYERS: readonly RadialLayerEntry[] = Object.values(RADIAL_LAYER_CATALOG);

export const RADIAL_LAYERS_BY_DOMAIN: Record<RadialLayerDomainId, readonly RadialLayerEntry[]> = {
  air_space: RADIAL_LAYERS.filter((l) => l.domain === 'air_space'),
  maritime_infra: RADIAL_LAYERS.filter((l) => l.domain === 'maritime_infra'),
  cyber_sigint: RADIAL_LAYERS.filter((l) => l.domain === 'cyber_sigint'),
  hazards_intel: RADIAL_LAYERS.filter((l) => l.domain === 'hazards_intel'),
  civic_local: RADIAL_LAYERS.filter((l) => l.domain === 'civic_local'),
};

const MODULE_ACCENT = RADIAL_DOMAIN_BY_ID.modules_tools.accent;

/**
 * 6th radial domain: workspace FloatingPanel drawers + top-level modal actions.
 */
export const RADIAL_MODULES: readonly RadialModuleEntry[] = [
  {
    id: 'shodan',
    kind: 'panel',
    panelId: 'shodan',
    shortLabel: 'SHODAN',
    label: 'Shodan Connector',
    description: 'Query internet-facing hosts and project results onto the map',
    keywords: ['ports', 'hosts', 'iot', 'recon', 'search', 'panel'],
    accent: MODULE_ACCENT,
  },
  {
    id: 'recon',
    kind: 'panel',
    panelId: 'recon',
    shortLabel: 'RECON',
    label: 'Recon Toolkit',
    description: 'Active OSINT domain, DNS, WHOIS & certificate reconnaissance',
    keywords: ['osint', 'dns', 'whois', 'toolkit', 'scan', 'panel'],
    accent: MODULE_ACCENT,
  },
  {
    id: 'cyber-threats',
    kind: 'panel',
    panelId: 'cyber-threats',
    shortLabel: 'CYBER FEED',
    label: 'Cyber Threats',
    description: 'Live CISA KEV vulnerability stream and C2 feed triage',
    keywords: ['cisa', 'kev', 'malware', 'cve', 'infosec', 'panel'],
    accent: MODULE_ACCENT,
  },
  {
    id: 'supply-chain',
    kind: 'panel',
    panelId: 'supply-chain',
    shortLabel: 'SUPPLY',
    label: 'Supply Chain',
    description: 'Monitor Tier 1/2 supplier hubs and maritime chokepoints',
    keywords: ['scm', 'logistics', 'suppliers', 'trade', 'panel'],
    accent: MODULE_ACCENT,
  },
  {
    id: 'civic',
    kind: 'panel',
    panelId: 'civic',
    shortLabel: 'CIVIC',
    label: 'Civic — Officials & Elections',
    description: 'Inspect local officials, ballot districts and civic feeds',
    keywords: ['officials', 'elections', 'representatives', 'districts', 'panel'],
    accent: MODULE_ACCENT,
  },
  {
    id: 'ai-intel',
    kind: 'panel',
    panelId: 'ai-intel',
    shortLabel: 'AI INTEL',
    label: 'AI Intel',
    description: 'Autonomous intelligence briefs, watchdogs & cross-layer fusion',
    keywords: ['ai', 'agent', 'briefing', 'analysis', 'llm', 'panel'],
    accent: MODULE_ACCENT,
  },
  {
    id: 'mesh-chat',
    kind: 'panel',
    panelId: 'mesh-chat',
    shortLabel: 'MESH CHAT',
    label: 'Mesh Chat',
    description: 'Infonet mesh comms, Wormhole channels & peer chat',
    keywords: ['chat', 'infonet', 'wormhole', 'comms', 'messages', 'panel'],
    accent: MODULE_ACCENT,
  },
  {
    id: 'time-machine',
    kind: 'panel',
    panelId: 'time-machine',
    shortLabel: 'TIMELINE',
    label: 'Time Machine',
    description: 'Scrub historical snapshots and replay global telemetry',
    keywords: ['history', 'replay', 'playback', 'time', 'scrub', 'panel'],
    accent: MODULE_ACCENT,
  },
  {
    id: 'data-filters',
    kind: 'panel',
    panelId: 'data-filters',
    shortLabel: 'FILTERS',
    label: 'Data Filters',
    description: 'Filter flights, vessels and telemetry by callsign, flag & type',
    keywords: ['filter', 'query', 'callsign', 'airline', 'country', 'panel'],
    accent: MODULE_ACCENT,
  },
  {
    id: 'settings',
    kind: 'action',
    actionId: 'settings',
    shortLabel: 'SETTINGS',
    label: 'System Settings',
    description: 'Configure API keys, feeds, Shodan, SAR & node options',
    keywords: ['config', 'preferences', 'api', 'keys', 'options', 'modal'],
    accent: MODULE_ACCENT,
  },
  {
    id: 'legend',
    kind: 'action',
    actionId: 'legend',
    shortLabel: 'MAP KEY',
    label: 'Map Legend',
    description: 'Reference icon symbology, altitude scales & threat tiers',
    keywords: ['key', 'legend', 'symbols', 'icons', 'help', 'modal'],
    accent: MODULE_ACCENT,
  },
] as const;

/**
 * Heavy/redundant imagery & corridor tiles excluded from bulk "ALL ON" activation,
 * mirroring WorldviewLeftPanel's TOGGLE_ALL_EXCLUDED_LAYERS guard.
 */
export const RADIAL_ALL_ON_EXCLUDED_LAYERS: ReadonlySet<keyof ActiveLayers> = new Set<
  keyof ActiveLayers
>([
  'gibs_imagery',
  'highres_satellite',
  'sentinel_hub',
  'viirs_nightlights',
  'road_corridor_trends',
]);

function makeAllFalseLayers(): ActiveLayers {
  const base = getDefaultActiveLayers();
  const out = { ...base };
  for (const key of Object.keys(out) as Array<keyof ActiveLayers>) {
    out[key] = false;
  }
  return out;
}

function buildPresetFromKeys(enabledKeys: readonly (keyof ActiveLayers)[]): ActiveLayers {
  const next = makeAllFalseLayers();
  for (const key of enabledKeys) {
    next[key] = true;
  }
  return next;
}

export const MINIMAL_PRESET_KEYS: readonly (keyof ActiveLayers)[] = [
  'flights',
  'military',
  'satellites',
  'earthquakes',
  'global_incidents',
];

export const CYBER_PRESET_KEYS: readonly (keyof ActiveLayers)[] = [
  'cyber_threats',
  'malware_c2',
  'shodan_overlay',
  'internet_outages',
  'datacenters',
  'submarine_cables',
  'sigint_meshtastic',
  'telegram_osint',
];

export const CIVIC_PRESET_KEYS: readonly (keyof ActiveLayers)[] = [
  'civic_alpr',
  'civic_datacenters',
  'civic_projects',
  'civic_representatives',
  'civic_congressional',
  'civic_counties',
  'twin_town',
  'aither_twins_spaces',
];

export function buildMinimalLayers(): ActiveLayers {
  return buildPresetFromKeys(MINIMAL_PRESET_KEYS);
}

export function buildCyberLayers(): ActiveLayers {
  return buildPresetFromKeys(CYBER_PRESET_KEYS);
}

export function buildCivicLayers(): ActiveLayers {
  return buildPresetFromKeys(CIVIC_PRESET_KEYS);
}

export function buildAllOnLayers(current?: ActiveLayers): ActiveLayers {
  const base = current ? { ...current } : getDefaultActiveLayers();
  for (const key of Object.keys(base) as Array<keyof ActiveLayers>) {
    if (!RADIAL_ALL_ON_EXCLUDED_LAYERS.has(key)) {
      base[key] = true;
    }
  }
  return base;
}

export function buildResetLayers(): ActiveLayers {
  return getDefaultActiveLayers();
}

export const RADIAL_PRESETS: readonly RadialPresetMeta[] = [
  {
    id: 'minimal',
    label: 'MINIMAL',
    description: 'Clean globe: flights, military, satellites, earthquakes, incidents',
    build: buildMinimalLayers,
  },
  {
    id: 'cyber',
    label: 'CYBER',
    description: 'Cyber threats, C2, Shodan, outages, cables, datacenters, mesh & Telegram',
    build: buildCyberLayers,
  },
  {
    id: 'civic',
    label: 'CIVIC',
    description: 'ALPR, civic DCs, federal projects, reps, districts, counties & Twin Town',
    build: buildCivicLayers,
  },
  {
    id: 'all_on',
    label: 'ALL ON',
    description: 'Enable all safe real-time telemetry layers (keeps heavy imagery tiles off)',
    build: () => buildAllOnLayers(),
  },
  {
    id: 'reset',
    label: 'RESET',
    description: 'Restore shipped default layer configuration',
    build: buildResetLayers,
  },
] as const;

export function countActiveLayersInDomain(
  activeLayers: ActiveLayers,
  domainId: RadialLayerDomainId,
): { active: number; total: number } {
  const entries = RADIAL_LAYERS_BY_DOMAIN[domainId];
  let active = 0;
  for (const entry of entries) {
    if (activeLayers[entry.key]) active += 1;
  }
  return { active, total: entries.length };
}

export function countTotalActiveLayers(activeLayers: ActiveLayers): {
  active: number;
  total: number;
} {
  let active = 0;
  for (const entry of RADIAL_LAYERS) {
    if (activeLayers[entry.key]) active += 1;
  }
  return { active, total: RADIAL_LAYERS.length };
}

/**
 * Instant substring search across every layer and module (label, shortLabel, key,
 * description, source, domain name, and keywords).
 */
export function searchRadialCatalog(rawQuery: string): RadialSearchMatch[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);

  const scored: Array<{ score: number; match: RadialSearchMatch }> = [];

  for (const entry of RADIAL_LAYERS) {
    const domain = RADIAL_DOMAIN_BY_ID[entry.domain];
    const haystack = [
      entry.shortLabel,
      entry.label,
      entry.key,
      entry.description,
      entry.source,
      domain.label,
      ...entry.keywords,
    ]
      .join(' ')
      .toLowerCase();

    if (!terms.every((t) => haystack.includes(t))) continue;

    let score = 1;
    const shortLower = entry.shortLabel.toLowerCase();
    const labelLower = entry.label.toLowerCase();
    if (shortLower === q || entry.key.toLowerCase() === q) score = 100;
    else if (shortLower.startsWith(q) || labelLower.startsWith(q)) score = 60;
    else if (labelLower.includes(q)) score = 30;
    else if (entry.keywords.some((kw) => kw.toLowerCase().includes(q))) score = 15;

    scored.push({
      score,
      match: { kind: 'layer', entry, accent: domain.accent },
    });
  }

  for (const entry of RADIAL_MODULES) {
    const domain = RADIAL_DOMAIN_BY_ID.modules_tools;
    const haystack = [
      entry.shortLabel,
      entry.label,
      entry.id,
      entry.description,
      domain.label,
      ...entry.keywords,
    ]
      .join(' ')
      .toLowerCase();

    if (!terms.every((t) => haystack.includes(t))) continue;

    let score = 1;
    const shortLower = entry.shortLabel.toLowerCase();
    const labelLower = entry.label.toLowerCase();
    if (shortLower === q || entry.id.toLowerCase() === q) score = 95;
    else if (shortLower.startsWith(q) || labelLower.startsWith(q)) score = 55;
    else if (labelLower.includes(q)) score = 28;
    else if (entry.keywords.some((kw) => kw.toLowerCase().includes(q))) score = 14;

    scored.push({
      score,
      match: { kind: 'module', entry, accent: entry.accent },
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.match);
}

// ─── PURE SVG GEOMETRY MATH ──────────────────────────────────────────────────

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Convert polar coordinates (0° = 12 o'clock, increasing clockwise) to SVG Cartesian (x, y).
 */
export function polarToCartesian(
  cx: number,
  cy: number,
  r: number,
  deg: number,
): { x: number; y: number } {
  const rad = ((deg - 90) * Math.PI) / 180;
  return {
    x: round3(cx + r * Math.cos(rad)),
    y: round3(cy + r * Math.sin(rad)),
  };
}

/**
 * Build a closed SVG path `d` string for an annular sector (curved ring wedge)
 * spanning [startDeg, endDeg] clockwise from 12 o'clock between rInner and rOuter.
 */
export function describeAnnularSector(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startDeg: number,
  endDeg: number,
): string {
  const rawSweep = endDeg - startDeg;
  const sweep = Math.min(Math.max(rawSweep, 0.01), 359.99);
  const clampedEnd = startDeg + sweep;
  const largeArc = sweep > 180 ? 1 : 0;

  const outerStart = polarToCartesian(cx, cy, rOuter, startDeg);
  const outerEnd = polarToCartesian(cx, cy, rOuter, clampedEnd);
  const innerEnd = polarToCartesian(cx, cy, rInner, clampedEnd);
  const innerStart = polarToCartesian(cx, cy, rInner, startDeg);

  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${round3(rOuter)} ${round3(rOuter)} 0 ${largeArc} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A ${round3(rInner)} ${round3(rInner)} 0 ${largeArc} 0 ${innerStart.x} ${innerStart.y}`,
    'Z',
  ].join(' ');
}

/**
 * Build an open SVG arc path `d` string along radius `r` from startDeg to endDeg clockwise.
 */
export function describeArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
): string {
  const rawSweep = endDeg - startDeg;
  const sweep = Math.min(Math.max(rawSweep, 0.01), 359.99);
  const clampedEnd = startDeg + sweep;
  const largeArc = sweep > 180 ? 1 : 0;
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, clampedEnd);
  return `M ${start.x} ${start.y} A ${round3(r)} ${round3(r)} 0 ${largeArc} 1 ${end.x} ${end.y}`;
}

/**
 * Midpoint of an annular sector — ideal anchor for crisp upright SVG labels.
 */
export function sectorMidpoint(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startDeg: number,
  endDeg: number,
): { x: number; y: number; midDeg: number } {
  const midDeg = (startDeg + endDeg) / 2;
  const rMid = (rInner + rOuter) / 2;
  const { x, y } = polarToCartesian(cx, cy, rMid, midDeg);
  return { x, y, midDeg };
}

/**
 * Convert a #rrggbb hex string to rgba(r, g, b, alpha) for clean hairline strokes & fills.
 */
export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(255,255,255,${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}
