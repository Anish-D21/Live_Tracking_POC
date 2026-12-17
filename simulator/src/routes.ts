export interface Waypoint {
  lat: number;
  lng: number;
  targetSpeedKmh: number;
}

export interface RouteLoop {
  name: string;
  waypoints: Waypoint[];
}

// Realistic Mumbai / Vasai arterial loops
export const MUMBAI_VASAI_LOOPS: RouteLoop[] = [
  {
    name: 'Vasai West - Naigaon Loop',
    waypoints: [
      { lat: 19.3919, lng: 72.8397, targetSpeedKmh: 38 },
      { lat: 19.3812, lng: 72.8331, targetSpeedKmh: 44 },
      { lat: 19.3665, lng: 72.8425, targetSpeedKmh: 48 },
      { lat: 19.3542, lng: 72.8528, targetSpeedKmh: 32 },
      { lat: 19.3638, lng: 72.8664, targetSpeedKmh: 45 },
      { lat: 19.3824, lng: 72.8615, targetSpeedKmh: 42 },
      { lat: 19.3955, lng: 72.8492, targetSpeedKmh: 28 },
    ],
  },
  {
    name: 'Virar - Vasai NH48 Corridor',
    waypoints: [
      { lat: 19.4559, lng: 72.8114, targetSpeedKmh: 52 },
      { lat: 19.4422, lng: 72.8318, targetSpeedKmh: 56 },
      { lat: 19.4235, lng: 72.8562, targetSpeedKmh: 58 },
      { lat: 19.3982, lng: 72.8744, targetSpeedKmh: 50 },
      { lat: 19.4105, lng: 72.8425, targetSpeedKmh: 34 },
      { lat: 19.4368, lng: 72.8185, targetSpeedKmh: 42 },
    ],
  },
  {
    name: 'Mira Road - Borivali Western Express',
    waypoints: [
      { lat: 19.2813, lng: 72.8685, targetSpeedKmh: 46 },
      { lat: 19.2615, lng: 72.8648, targetSpeedKmh: 52 },
      { lat: 19.2307, lng: 72.8567, targetSpeedKmh: 44 },
      { lat: 19.2183, lng: 72.8452, targetSpeedKmh: 26 },
      { lat: 19.2405, lng: 72.8408, targetSpeedKmh: 38 },
      { lat: 19.2682, lng: 72.8512, targetSpeedKmh: 41 },
    ],
  },
  {
    name: 'Andheri - BKC Urban Loop',
    waypoints: [
      { lat: 19.1197, lng: 72.8464, targetSpeedKmh: 32 },
      { lat: 19.0972, lng: 72.8548, targetSpeedKmh: 38 },
      { lat: 19.0658, lng: 72.8685, targetSpeedKmh: 29 },
      { lat: 19.0544, lng: 72.8402, targetSpeedKmh: 42 },
      { lat: 19.0825, lng: 72.8321, targetSpeedKmh: 36 },
      { lat: 19.1112, lng: 72.8365, targetSpeedKmh: 12 },
    ],
  },
  {
    name: 'Powai - Thane Eastern Express',
    waypoints: [
      { lat: 19.1176, lng: 72.906, targetSpeedKmh: 44 },
      { lat: 19.1415, lng: 72.9312, targetSpeedKmh: 54 },
      { lat: 19.1765, lng: 72.9522, targetSpeedKmh: 56 },
      { lat: 19.1972, lng: 72.9685, targetSpeedKmh: 34 },
      { lat: 19.1642, lng: 72.9395, targetSpeedKmh: 48 },
      { lat: 19.1288, lng: 72.9182, targetSpeedKmh: 14 },
    ],
  },
];
