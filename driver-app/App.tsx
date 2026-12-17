import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import { StatusBar } from 'expo-status-bar';
import {
  enqueueBufferedPackets,
  getBufferedCount,
  initBufferDb,
} from './src/storage/offlineQueue';
import {
  LOCATION_TASK_NAME,
  TelemetrySnapshot,
  getRuntimeConfig,
  nextSequence,
  processLocationObject,
  resetAdaptiveState,
  subscribeTelemetry,
  updateCounters,
  updateRuntimeConfig,
} from './src/telemetry/backgroundTask';
import { TelemetryPacket } from './src/telemetry/schema';
import { flushOfflineBuffer } from './src/telemetry/transport';

function formatReasonLabel(snapshot: TelemetrySnapshot): string {
  const d = snapshot.lastDecision;
  if (!d) return 'Waiting for GPS fix...';
  switch (d.reason) {
    case 'jitter_filtered':
      return 'Filtered (speed < 5 km/h or accuracy > 25m)';
    case 'heading_turn':
      return `Immediate send (turn ${Math.round(d.headingDelta)}° > 15°)`;
    case 'fast_5s':
      return 'Sent on 5s cadence (> 15 km/h)';
    case 'cruise_15s':
      return 'Sent on 15s cadence (3-15 km/h)';
    case 'initial':
      return 'Initial duty fix transmitted';
    case 'interval_wait':
      return `Waiting (${d.targetIntervalSec}s adaptive interval)`;
  }
}

export default function App() {
  const initialCfg = getRuntimeConfig();
  const [serverUrl, setServerUrl] = useState(initialCfg.serverUrl);
  const [tenantId, setTenantId] = useState(initialCfg.tenantId);
  const [vehicleId, setVehicleId] = useState(initialCfg.vehicleId);
  const [onDuty, setOnDuty] = useState(false);
  const [fgGranted, setFgGranted] = useState(false);
  const [bgGranted, setBgGranted] = useState(false);
  const [snapshot, setSnapshot] = useState<TelemetrySnapshot>({
    lastPacket: null,
    lastDecision: null,
    sentCount: 0,
    bufferedCount: 0,
    online: true,
    lastError: null,
    lastRawSpeedKmh: 0,
    lastRawAccuracyM: 0,
    lastRawHeading: 0,
  });

  const fgSubRef = useRef<Location.LocationSubscription | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      await initBufferDb();
      const count = await getBufferedCount();
      if (active) {
        updateCounters({ bufferedCount: count });
      }
    })();

    const unsubscribe = subscribeTelemetry((next) => {
      if (active) setSnapshot(next);
    });

    return () => {
      active = false;
      unsubscribe();
      fgSubRef.current?.remove();
    };
  }, []);

  useEffect(() => {
    updateRuntimeConfig({ serverUrl, tenantId, vehicleId });
  }, [serverUrl, tenantId, vehicleId]);

  async function ensurePermissions(): Promise<boolean> {
    const fg = await Location.requestForegroundPermissionsAsync();
    const fgOk = fg.status === 'granted';
    setFgGranted(fgOk);
    if (!fgOk) {
      Alert.alert(
        'Location Permission Required',
        'Foreground location permission is required to start duty tracking.',
      );
      return false;
    }

    const bg = await Location.requestBackgroundPermissionsAsync();
    const bgOk = bg.status === 'granted';
    setBgGranted(bgOk);
    return true;
  }

  async function startDutyTracking(): Promise<void> {
    const ok = await ensurePermissions();
    if (!ok) return;

    resetAdaptiveState();

    // Flush any previously buffered points when coming on duty
    const flushRes = await flushOfflineBuffer(serverUrl);
    updateCounters({
      sentCount: snapshot.sentCount + flushRes.flushedCount,
      bufferedCount: flushRes.bufferedCount,
      online: flushRes.online,
      lastError: flushRes.error,
    });

    fgSubRef.current?.remove();
    fgSubRef.current = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.BestForNavigation,
        timeInterval: 1000,
        distanceInterval: 0,
      },
      (loc) => {
        void processLocationObject(loc);
      },
    );

    try {
      const started = await Location.hasStartedLocationUpdatesAsync(
        LOCATION_TASK_NAME,
      );
      if (!started) {
        await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
          accuracy: Location.Accuracy.High,
          timeInterval: 5000,
          distanceInterval: 0,
          foregroundService: {
            notificationTitle: 'FleetPulse Duty Tracking Active',
            notificationBody: `Streaming adaptive GPS telemetry for ${vehicleId}`,
            notificationColor: '#10B981',
          },
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      updateCounters({ lastError: `Background service note: ${message}` });
    }

    setOnDuty(true);
  }

  async function stopDutyTracking(): Promise<void> {
    fgSubRef.current?.remove();
    fgSubRef.current = null;

    try {
      const started = await Location.hasStartedLocationUpdatesAsync(
        LOCATION_TASK_NAME,
      );
      if (started) {
        await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
      }
    } catch {
      // Ignore if task was not active
    }

    setOnDuty(false);
  }

  async function handleSimulateDeadZone(): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    const packets: TelemetryPacket[] = [];
    const baseLat = snapshot.lastPacket?.lat ?? 19.3919;
    const baseLng = snapshot.lastPacket?.lng ?? 72.8397;

    for (let i = 0; i < 10; i++) {
      packets.push({
        tenant_id: tenantId.trim() || 't_102',
        vehicle_id: vehicleId.trim() || 'v_8841',
        device_id: initialCfg.deviceId,
        ts: now - (9 - i) * 5,
        lat: Number((baseLat + i * 0.00045).toFixed(6)),
        lng: Number((baseLng + i * 0.0003).toFixed(6)),
        speed_kmh: 36.5,
        heading: 38,
        accuracy_m: 7,
        ignition: true,
        event: 'DEAD_ZONE_SIM',
        seq: nextSequence(),
      });
    }

    const bufferedCount = await enqueueBufferedPackets(packets);
    updateCounters({
      bufferedCount,
      online: false,
      lastError: 'Simulated dead-zone: 10 points queued in SQLite',
    });
  }

  async function handleFlushNow(): Promise<void> {
    const res = await flushOfflineBuffer(serverUrl);
    updateCounters({
      sentCount: snapshot.sentCount + res.flushedCount,
      bufferedCount: res.bufferedCount,
      online: res.online,
      lastError: res.error,
    });
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>FleetPulse Driver</Text>
          <View
            style={[
              styles.badge,
              onDuty ? styles.badgeActive : styles.badgeInactive,
            ]}
          >
            <Text style={styles.badgeText}>
              {onDuty ? 'ON DUTY' : 'OFF DUTY'}
            </Text>
          </View>
        </View>

        {/* DPDP Consent Banner */}
        <View
          style={[
            styles.consentCard,
            onDuty ? styles.consentActive : styles.consentIdle,
          ]}
        >
          <Text style={styles.consentTitle}>
            {onDuty
              ? 'DPDP Consent Active: Live Location Telemetry Enabled'
              : 'DPDP Consent Notice: Tracking Paused'}
          </Text>
          <Text style={styles.consentBody}>
            {onDuty
              ? 'Your GPS position, speed, and heading are transmitted only during this duty shift. Tap "Stop Duty Tracking" at any time to revoke transmission.'
              : 'No location data is collected or transmitted while Off Duty. Tap "Start Duty Tracking" to grant shift telemetry consent.'}
          </Text>
        </View>

        {/* Primary Duty Toggle */}
        <TouchableOpacity
          style={[
            styles.dutyButton,
            onDuty ? styles.stopButton : styles.startButton,
          ]}
          onPress={() => {
            if (onDuty) {
              void stopDutyTracking();
            } else {
              void startDutyTracking();
            }
          }}
        >
          <Text style={styles.dutyButtonText}>
            {onDuty ? 'Stop Duty Tracking' : 'Start Duty Tracking'}
          </Text>
        </TouchableOpacity>

        {/* Packet Counters */}
        <View style={styles.counterRow}>
          <View style={styles.counterCard}>
            <Text style={styles.counterValue}>{snapshot.sentCount}</Text>
            <Text style={styles.counterLabel}>Packets Sent</Text>
          </View>
          <View style={styles.counterCard}>
            <Text
              style={[
                styles.counterValue,
                snapshot.bufferedCount > 0 && styles.warnText,
              ]}
            >
              {snapshot.bufferedCount}
            </Text>
            <Text style={styles.counterLabel}>Buffered Offline (SQLite)</Text>
          </View>
        </View>

        {/* Server URL & Vehicle Config */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Backend Endpoint & Identity</Text>
          <Text style={styles.inputLabel}>Server URL (PC LAN IP or Tunnel)</Text>
          <TextInput
            style={styles.input}
            value={serverUrl}
            onChangeText={setServerUrl}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="http://192.168.1.100:8080"
            placeholderTextColor="#64748B"
          />

          <View style={styles.inlineRow}>
            <View style={styles.halfField}>
              <Text style={styles.inputLabel}>Tenant ID</Text>
              <TextInput
                style={styles.input}
                value={tenantId}
                onChangeText={setTenantId}
                autoCapitalize="none"
              />
            </View>
            <View style={styles.halfField}>
              <Text style={styles.inputLabel}>Vehicle ID</Text>
              <TextInput
                style={styles.input}
                value={vehicleId}
                onChangeText={setVehicleId}
                autoCapitalize="none"
              />
            </View>
          </View>
        </View>

        {/* Adaptive Engine & GPS Status */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Adaptive Telemetry Engine</Text>
          <Text style={styles.statusLine}>{formatReasonLabel(snapshot)}</Text>
          <View style={styles.metricsRow}>
            <Text style={styles.metricItem}>
              Speed: {snapshot.lastRawSpeedKmh} km/h
            </Text>
            <Text style={styles.metricItem}>
              Heading: {snapshot.lastRawHeading}°
            </Text>
            <Text style={styles.metricItem}>
              Acc: {snapshot.lastRawAccuracyM}m
            </Text>
          </View>
          <Text style={styles.permLine}>
            Permissions: FG {fgGranted ? 'OK' : 'Pending'} | BG{' '}
            {bgGranted ? 'OK' : 'Pending'} | Link{' '}
            {snapshot.online ? 'Online' : 'Offline/Buffered'}
          </Text>
          {snapshot.lastError ? (
            <Text style={styles.errorLine}>{snapshot.lastError}</Text>
          ) : null}
        </View>

        {/* Dead-Zone Simulator & Flush Controls */}
        <View style={styles.actionsColumn}>
          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={() => void handleSimulateDeadZone()}
          >
            <Text style={styles.secondaryButtonText}>
              Simulate Offline Dead-Zone (Buffer 10 pts)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.flushButton}
            onPress={() => void handleFlushNow()}
          >
            <Text style={styles.flushButtonText}>
              Flush Buffered Packets Now ({snapshot.bufferedCount})
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0B1120',
  },
  container: {
    padding: 16,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    color: '#F8FAFC',
    fontSize: 22,
    fontWeight: '700',
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeActive: {
    backgroundColor: '#065F46',
  },
  badgeInactive: {
    backgroundColor: '#334155',
  },
  badgeText: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '700',
  },
  consentCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  consentActive: {
    backgroundColor: '#052E16',
    borderColor: '#10B981',
  },
  consentIdle: {
    backgroundColor: '#1E293B',
    borderColor: '#475569',
  },
  consentTitle: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  consentBody: {
    color: '#CBD5E1',
    fontSize: 12,
    lineHeight: 17,
  },
  dutyButton: {
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  startButton: {
    backgroundColor: '#10B981',
  },
  stopButton: {
    backgroundColor: '#EF4444',
  },
  dutyButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
  },
  counterRow: {
    flexDirection: 'row',
    gap: 12,
  },
  counterCard: {
    flex: 1,
    backgroundColor: '#111827',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#1F2937',
    alignItems: 'center',
  },
  counterValue: {
    color: '#38BDF8',
    fontSize: 28,
    fontWeight: '800',
  },
  warnText: {
    color: '#F59E0B',
  },
  counterLabel: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 4,
    textAlign: 'center',
  },
  card: {
    backgroundColor: '#111827',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#1F2937',
    gap: 8,
  },
  sectionTitle: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
  },
  inputLabel: {
    color: '#94A3B8',
    fontSize: 12,
  },
  input: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    color: '#F8FAFC',
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  inlineRow: {
    flexDirection: 'row',
    gap: 10,
  },
  halfField: {
    flex: 1,
    gap: 4,
  },
  statusLine: {
    color: '#E2E8F0',
    fontSize: 13,
    fontWeight: '600',
  },
  metricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  metricItem: {
    color: '#94A3B8',
    fontSize: 12,
  },
  permLine: {
    color: '#64748B',
    fontSize: 11,
  },
  errorLine: {
    color: '#FBBF24',
    fontSize: 12,
  },
  actionsColumn: {
    gap: 10,
    marginBottom: 20,
  },
  secondaryButton: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#FBBF24',
    fontSize: 14,
    fontWeight: '700',
  },
  flushButton: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#38BDF8',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  flushButtonText: {
    color: '#38BDF8',
    fontSize: 13,
    fontWeight: '600',
  },
});
