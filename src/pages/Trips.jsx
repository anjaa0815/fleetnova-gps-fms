import React, { useState, useEffect } from 'react';
import {
  Navigation,
  Plus,
  Search,
  Play,
  CheckCircle,
  XCircle,
  Eye,
  Calendar,
  Truck,
  User,
  AlertTriangle,
  Clock,
  ArrowRight,
  MapPin,
  Link2,
  Scale
} from 'lucide-react';
import { MapContainer, TileLayer, Marker, Polyline } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import FitBounds from '../components/FitBounds.jsx';
import LocationPicker, { pinIcon } from '../components/LocationPicker.jsx';
import DataTable from '../components/DataTable.jsx';
import Modal from '../components/Modal.jsx';
import TrackingLinkModal from '../components/TrackingLinkModal.jsx';
import WeighbridgeModal from '../components/WeighbridgeModal.jsx';
import { summarizeWeighings, formatKg } from '../utils/weighing.js';
import { tripApi, vehicleApi, driverApi, geofenceApi } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useT } from '../i18n/LanguageContext.jsx';

// "📍 47.91860, 106.91770 · remove" under an input whose place is set on the map
function PointNote({ point, onClear }) {
  const { tr } = useT();
  return (
    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
      <MapPin size={11} style={{ verticalAlign: 'middle' }} /> {Number(point.lat).toFixed(5)}, {Number(point.lng).toFixed(5)}{' · '}
      <a href="#" onClick={(e) => { e.preventDefault(); onClear(); }} style={{ color: 'var(--accent-cyan)' }}>{tr('Remove from map')}</a>
    </div>
  );
}

// Origin (A) and destination (B) of a trip on a small map
function TripMap({ trip }) {
  const a = trip.sourcePoint ? [trip.sourcePoint.lat, trip.sourcePoint.lng] : null;
  const b = trip.destinationPoint ? [trip.destinationPoint.lat, trip.destinationPoint.lng] : null;
  const points = [a, b].filter(Boolean);
  return (
    <div style={{ height: '220px', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
      <MapContainer center={points[0]} zoom={11} style={{ height: '100%', width: '100%' }} scrollWheelZoom={false}>
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <FitBounds points={points} fitKey={trip._id} />
        {a && <Marker position={a} icon={pinIcon('A', '#2563eb')} />}
        {b && <Marker position={b} icon={pinIcon('B', '#10b981')} />}
        {a && b && <Polyline positions={[a, b]} pathOptions={{ color: '#64748b', weight: 2, dashArray: '6' }} />}
      </MapContainer>
    </div>
  );
}

// What a trip can carry; "Other" lets the dispatcher type their own. Strings are translation keys.
const CARGO_TYPES = [
  'General cargo',
  'Coal',
  'Ore & concentrate',
  'Fuel & liquids',
  'Food & groceries',
  'Refrigerated goods',
  'Construction materials',
  'Livestock',
  'Parcels & courier',
  'Passengers',
  'Hazardous goods',
  'Other'
];

export default function Trips() {
  const { tr } = useT();
  const { user, role } = useAuth();
  const canManage = role === 'admin' || role === 'fleet_manager';

  const [trips, setTrips] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [fences, setFences] = useState([]); // geofences that can mark the start and the end of a trip
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalRecords, setTotalRecords] = useState(0);

  // Modals
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [weighTrip, setWeighTrip] = useState(null); // trip whose weighbridge records are being edited
  const [linkTrip, setLinkTrip] = useState(null); // trip whose consignee link is being managed
  const [completeModalOpen, setCompleteModalOpen] = useState(false);
  const [activeTripToComplete, setActiveTripToComplete] = useState(null);
  const [completeData, setCompleteData] = useState({ actualEndDate: '', fuelUsed: 0, tripExpense: 0 });
  const [selectedTripDetails, setSelectedTripDetails] = useState(null);
  const [actionError, setActionError] = useState(null);

  // Form State
  const initialForm = {
    vehicleId: '',
    driverId: '',
    source: '',
    destination: '',
    sourcePoint: null,
    destinationPoint: null,
    sourceAuto: '', // the place name the map gave, so a new pin can replace it but never a name typed by hand
    destinationAuto: '',
    startDate: new Date().toISOString().split('T')[0] + 'T09:00',
    expectedEndDate: new Date(Date.now() + 2 * 86400000).toISOString().split('T')[0] + 'T18:00',
    distance: 100,
    purpose: tr('Cargo Delivery'),
    cargoType: 'General cargo',
    sourceGeofence: '',
    destinationGeofence: '',
    autoTrack: true,
    tripExpense: 0,
    notes: ''
  };
  const [formData, setFormData] = useState(initialForm);
  const [picking, setPicking] = useState(null); // 'source' | 'destination' while the map picker is open

  const placePicked = (picked) => {
    const field = picking;
    setFormData((f) => ({
      ...f,
      [`${field}Point`]: { lat: picked.lat, lng: picked.lng },
      ...(picked.label && (f[field] === '' || f[field] === f[`${field}Auto`]) ? { [field]: picked.label, [`${field}Auto`]: picked.label } : {})
    }));
    setPicking(null);
  };

  const fetchTrips = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: page.toString(),
        limit: '10',
        search,
        status: statusFilter
      });
      const res = await tripApi.getAll(params.toString());
      if (res.success) {
        setTrips(res.data);
        setTotalPages(res.totalPages || 1);
        setTotalRecords(res.totalRecords || 0);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const fetchAvailableRigs = async () => {
    try {
      const vRes = await vehicleApi.getAll('limit=100');
      const dRes = await driverApi.getAll('limit=100');
      if (vRes.success) setVehicles(vRes.data);
      if (dRes.success) setDrivers(dRes.data);
      geofenceApi.getAll().then((g) => g.success && setFences(g.data)).catch(() => {});
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchTrips();
  }, [page, statusFilter]);

  useEffect(() => {
    fetchAvailableRigs();
  }, []);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setPage(1);
    fetchTrips();
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setActionError(null);
    try {
      const { sourceAuto, destinationAuto, ...trip } = formData; // eslint-disable-line no-unused-vars
      await tripApi.create({ ...trip, sourceGeofence: trip.sourceGeofence || null, destinationGeofence: trip.destinationGeofence || null });
      setCreateModalOpen(false);
      setFormData(initialForm);
      fetchTrips();
      fetchAvailableRigs();
    } catch (err) {
      setActionError(err.message || 'Failed to create trip');
    }
  };

  const handleStartTrip = async (id) => {
    try {
      await tripApi.start(id);
      fetchTrips();
      fetchAvailableRigs();
    } catch (err) {
      alert(tr(err.message || 'Cannot start trip'));
    }
  };

  const openCompleteModal = (trip) => {
    setActiveTripToComplete(trip);
    setCompleteData({
      actualEndDate: new Date().toISOString().split('T')[0] + 'T' + new Date().toTimeString().split(' ')[0].slice(0, 5),
      fuelUsed: trip.fuelUsed || 50,
      tripExpense: trip.tripExpense || 2000
    });
    setActionError(null);
    setCompleteModalOpen(true);
  };

  const handleCompleteSubmit = async (e) => {
    e.preventDefault();
    if (!activeTripToComplete) return;
    try {
      await tripApi.complete(activeTripToComplete._id, completeData);
      setCompleteModalOpen(false);
      setActiveTripToComplete(null);
      fetchTrips();
      fetchAvailableRigs();
    } catch (err) {
      setActionError(err.message || 'Failed to complete trip');
    }
  };

  const handleCancelTrip = async (id) => {
    if (!confirm(tr("Are you sure you want to cancel this trip? Assigned vehicle and driver will be freed."))) return;
    try {
      await tripApi.cancel(id);
      fetchTrips();
      fetchAvailableRigs();
    } catch (err) {
      alert(tr(err.message || 'Failed to cancel trip'));
    }
  };

  const availableVehicles = vehicles.filter(v => v.status === 'Available');
  const availableDrivers = drivers.filter(d => d.status === 'Available');

  const columns = [
    {
      header: tr("Trip ID"),
      render: (t) => (
        <div>
          <strong style={{ color: 'var(--text-primary)' }}>{t.tripId}</strong>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{tr(t.purpose)}</div>
          {t.cargoType && <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{tr("Cargo type")}: {tr(t.cargoType)}</div>}
          {summarizeWeighings(t.weighings).netKg !== null && (
            <div style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)' }}>⚖ {tr('Net cargo')}: {formatKg(summarizeWeighings(t.weighings).netKg, { kg: tr('kg'), t: tr('t') })}</div>
          )}
        </div>
      )
    },
    {
      header: tr("Route & Distance"),
      render: (t) => (
        <div>
          <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            <span>{t.source}</span>
            <ArrowRight size={13} color="var(--primary)" />
            <span>{t.destination}</span>
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)' }}>
            {t.distance} {tr("km")}
          </div>
        </div>
      )
    },
    {
      header: tr("Vehicle & Driver"),
      render: (t) => (
        <div>
          <div style={{ fontWeight: 600, fontSize: '0.85rem' }}>
            {t.vehicle?.registrationNumber || tr("Vehicle")}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
            {t.driver?.name || tr("Driver")}
          </div>
        </div>
      )
    },
    {
      header: tr("Schedule"),
      render: (t) => (
        <div style={{ fontSize: '0.8rem' }}>
          <div>{tr("Start:")} {new Date(t.startDate).toLocaleDateString()}</div>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>
            {tr("Exp:")} {new Date(t.expectedEndDate).toLocaleDateString()}
          </div>
        </div>
      )
    },
    {
      header: tr("Status"),
      render: (t) => {
        const statusClass = `badge-${t.status.toLowerCase().replace(' ', '-')}`;
        return (
          <div>
            <span className={`badge ${statusClass}`}>{tr(t.status)}</span>
            {(t.autoStarted || t.autoCompleted) && (
              <div title={tr('Started or completed by the vehicle’s GPS')} style={{ fontSize: '0.7rem', color: 'var(--accent-cyan)', marginTop: '0.2rem' }}>
                {t.autoCompleted ? tr('Completed by GPS') : tr('Started by GPS')}
              </div>
            )}
          </div>
        );
      }
    },
    {
      header: tr("Actions"),
      width: '180px',
      render: (t) => (
        <div style={{ display: 'flex', gap: '0.35rem' }}>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => setSelectedTripDetails(t)}
            title={tr("View Details")}
          >
            <Eye size={13} />
          </button>

          {canManage && t.status !== 'Cancelled' && (
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => setWeighTrip(t)}
              title={tr('Weighbridge')}
              style={t.weighings && Object.keys(t.weighings).length ? { color: 'var(--accent-cyan)' } : undefined}
            >
              <Scale size={13} />
            </button>
          )}

          {canManage && t.status !== 'Cancelled' && (
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => setLinkTrip(t)}
              title={tr('Tracking link for the consignee')}
              style={t.trackingToken ? { color: 'var(--accent-cyan)' } : undefined}
            >
              <Link2 size={13} />
            </button>
          )}

          {/* Action triggers depending on trip status */}
          {t.status === 'Scheduled' && (
            <button
              className="btn btn-sm"
              onClick={() => handleStartTrip(t._id)}
              style={{ backgroundColor: 'rgba(59, 130, 246, 0.2)', color: 'var(--text-info)', border: '1px solid rgba(59, 130, 246, 0.4)' }}
              title={tr("Start Trip (Transitions vehicle to On Trip)")}
            >
              <Play size={13} /> {tr("Start")}
            </button>
          )}

          {t.status === 'In Progress' && (
            <button
              className="btn btn-sm"
              onClick={() => openCompleteModal(t)}
              style={{ backgroundColor: 'rgba(16, 185, 129, 0.2)', color: 'var(--text-success)', border: '1px solid rgba(16, 185, 129, 0.4)' }}
              title={tr("Complete Delivery (Returns rig to Available)")}
            >
              <CheckCircle size={13} /> {tr("Finish")}
            </button>
          )}

          {(t.status === 'Scheduled' || t.status === 'In Progress') && canManage && (
            <button
              className="btn btn-danger btn-sm"
              onClick={() => handleCancelTrip(t._id)}
              title={tr("Cancel Delivery")}
            >
              <XCircle size={13} />
            </button>
          )}
        </div>
      )
    }
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      {/* Controls Card */}
      <div className="card" style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <h2 style={{ fontSize: '1.25rem', fontWeight: 700 }}>{tr("Dispatch & Trip Management")}</h2>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              {tr("Schedule transit corridors, assign qualified drivers, and monitor delivery progress")}
            </p>
          </div>

          {canManage && (
            <button className="btn btn-primary" onClick={() => setCreateModalOpen(true)}>
              <Plus size={16} /> {tr("Schedule New Trip")}
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <form onSubmit={handleSearchSubmit} style={{ flex: '1 1 240px', position: 'relative' }}>
            <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="text"
              className="form-control"
              style={{ paddingLeft: '36px' }}
              placeholder={tr("Search by trip ID, source, destination, rig...")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </form>

          <select
            className="form-control"
            style={{ width: '160px' }}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="All">{tr("All Statuses")}</option>
            <option value="Scheduled">{tr("Scheduled")}</option>
            <option value="In Progress">{tr("In Progress")}</option>
            <option value="Completed">{tr("Completed")}</option>
            <option value="Cancelled">{tr("Cancelled")}</option>
          </select>
        </div>
      </div>

      {/* Main Table */}
      <DataTable
        columns={columns}
        data={trips}
        loading={loading}
        emptyMessage={tr("No trips found")}
        emptySubtext="Create a new trip schedule or modify your active filters."
        page={page}
        totalPages={totalPages}
        totalRecords={totalRecords}
        onPageChange={(p) => setPage(p)}
      />

      {/* Schedule Trip Modal */}
      <Modal
        isOpen={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title={tr("Schedule Commercial Trip Dispatch")}
      >
        {actionError && (
          <div
            style={{
              padding: '0.75rem',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'rgba(244, 63, 94, 0.15)',
              border: '1px solid rgba(244, 63, 94, 0.3)',
              color: 'var(--text-danger)',
              fontSize: '0.85rem',
              marginBottom: '1rem'
            }}
          >
            {tr(actionError)}
          </div>
        )}

        <form onSubmit={handleCreateSubmit}>
          <div className="grid-cols-2" style={{ gap: '0.75rem' }}>
            <div className="form-group">
              <label className="form-label">{tr("Select Available Vehicle *")}</label>
              <select
                className="form-control"
                value={formData.vehicleId}
                onChange={(e) => setFormData({ ...formData, vehicleId: e.target.value })}
                required
              >
                <option value="">{tr("-- Choose Available Rig --")}</option>
                {availableVehicles.map((v) => (
                  <option key={v._id} value={v._id}>
                    {tr(v.registrationNumber)} ({tr(v.brand)} {tr(v.model)}) - {tr(v.vehicleType)}
                  </option>
                ))}
              </select>
              {availableVehicles.length === 0 && (
                <span style={{ fontSize: '0.7rem', color: 'var(--text-warning)' }}>
                  {tr("⚠️ No vehicles currently marked 'Available'.")}
                </span>
              )}
            </div>

            <div className="form-group">
              <label className="form-label">{tr("Select Available Driver *")}</label>
              <select
                className="form-control"
                value={formData.driverId}
                onChange={(e) => setFormData({ ...formData, driverId: e.target.value })}
                required
              >
                <option value="">{tr("-- Choose Available Operator --")}</option>
                {availableDrivers.map((d) => (
                  <option key={d._id} value={d._id}>
                    {tr(d.name)} ({tr(d.driverId)})
                  </option>
                ))}
              </select>
              {availableDrivers.length === 0 && (
                <span style={{ fontSize: '0.7rem', color: 'var(--text-warning)' }}>
                  {tr("⚠️ No drivers currently marked 'Available'.")}
                </span>
              )}
            </div>
          </div>

          <div className="grid-cols-2" style={{ gap: '0.75rem' }}>
            <div className="form-group">
              <label className="form-label">{tr("Origin / Source Hub *")}</label>
              <div style={{ display: 'flex', gap: '0.4rem' }}>
                <input
                  type="text"
                  className="form-control"
                  placeholder={tr("e.g. New Delhi ICD")}
                  value={formData.source}
                  onChange={(e) => setFormData({ ...formData, source: e.target.value })}
                  required
                />
                <button type="button" className="btn btn-secondary" title={tr('Choose on the map')} aria-label={tr('Choose on the map')} onClick={() => setPicking('source')}>
                  <MapPin size={16} color={formData.sourcePoint ? 'var(--accent-emerald)' : undefined} />
                </button>
              </div>
              {formData.sourcePoint && <PointNote point={formData.sourcePoint} onClear={() => setFormData({ ...formData, sourcePoint: null })} />}
            </div>
            <div className="form-group">
              <label className="form-label">{tr("Destination Facility *")}</label>
              <div style={{ display: 'flex', gap: '0.4rem' }}>
                <input
                  type="text"
                  className="form-control"
                  placeholder={tr("e.g. Mundra Port, Gujarat")}
                  value={formData.destination}
                  onChange={(e) => setFormData({ ...formData, destination: e.target.value })}
                  required
                />
                <button type="button" className="btn btn-secondary" title={tr('Choose on the map')} aria-label={tr('Choose on the map')} onClick={() => setPicking('destination')}>
                  <MapPin size={16} color={formData.destinationPoint ? 'var(--accent-emerald)' : undefined} />
                </button>
              </div>
              {formData.destinationPoint && <PointNote point={formData.destinationPoint} onClear={() => setFormData({ ...formData, destinationPoint: null })} />}
            </div>
          </div>

          <div className="grid-cols-2" style={{ gap: '0.75rem' }}>
            <div className="form-group">
              <label className="form-label">{tr("Departure geofence (optional)")}</label>
              <select className="form-control" value={formData.sourceGeofence} onChange={(e) => setFormData({ ...formData, sourceGeofence: e.target.value })}>
                <option value="">{formData.sourcePoint ? tr('Map point of the origin') : tr('None')}</option>
                {fences.map((g) => <option key={g._id} value={g._id}>{g.name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">{tr("Arrival geofence (optional)")}</label>
              <select className="form-control" value={formData.destinationGeofence} onChange={(e) => setFormData({ ...formData, destinationGeofence: e.target.value })}>
                <option value="">{formData.destinationPoint ? tr('Map point of the destination') : tr('None')}</option>
                {fences.map((g) => <option key={g._id} value={g._id}>{g.name}</option>)}
              </select>
            </div>
          </div>
          <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
            <input type="checkbox" style={{ marginTop: '0.2rem' }} checked={formData.autoTrack} onChange={(e) => setFormData({ ...formData, autoTrack: e.target.checked })} />
            <span>{tr('Start and complete this trip automatically by GPS: it starts when the vehicle leaves the departure place and completes when it arrives. Needs the setting in Settings to be on, and a geofence or a map point for the place.')}</span>
          </label>

          <div className="grid-cols-3" style={{ gap: '0.75rem' }}>
            <div className="form-group">
              <label className="form-label">{tr("Estimated Distance (km) *")}</label>
              <input
                type="number"
                className="form-control"
                value={formData.distance}
                onChange={(e) => setFormData({ ...formData, distance: e.target.value })}
                required
              />
            </div>
            <div className="form-group">
              <label className="form-label">{tr("Start Date & Time *")}</label>
              <input
                type="datetime-local"
                className="form-control"
                value={formData.startDate}
                onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                required
              />
            </div>
            <div className="form-group">
              <label className="form-label">{tr("Expected Arrival Date *")}</label>
              <input
                type="datetime-local"
                className="form-control"
                value={formData.expectedEndDate}
                onChange={(e) => setFormData({ ...formData, expectedEndDate: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="grid-cols-2" style={{ gap: '0.75rem' }}>
            <div className="form-group">
              <label className="form-label">{tr("Cargo type")}</label>
              <select
                className="form-control"
                value={CARGO_TYPES.includes(formData.cargoType) ? formData.cargoType : 'Other'}
                onChange={(e) => setFormData({ ...formData, cargoType: e.target.value === 'Other' ? ' ' : e.target.value })}
              >
                {CARGO_TYPES.map((c) => <option key={c} value={c}>{tr(c)}</option>)}
              </select>
              {!CARGO_TYPES.includes(formData.cargoType) && (
                <input
                  type="text"
                  className="form-control"
                  style={{ marginTop: '0.4rem' }}
                  maxLength={60}
                  placeholder={tr("Type the cargo")}
                  value={formData.cargoType.trimStart()}
                  onChange={(e) => setFormData({ ...formData, cargoType: e.target.value || ' ' })}
                />
              )}
            </div>
            <div className="form-group">
              <label className="form-label">{tr("Trip Cargo Purpose")}</label>
              <input
                type="text"
                className="form-control"
                placeholder={tr("e.g. High-tech Electronics Consignment")}
                value={formData.purpose}
                onChange={(e) => setFormData({ ...formData, purpose: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">{tr("Advance Trip Allowance (₮)")}</label>
              <input
                type="number"
                className="form-control"
                value={formData.tripExpense}
                onChange={(e) => setFormData({ ...formData, tripExpense: e.target.value })}
              />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">{tr("Transit Instructions")}</label>
            <textarea
              className="form-control"
              rows={2}
              placeholder={tr("e.g. Mandatory temperature check every 6 hours, avoid NH-8 bypass...")}
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.25rem' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateModalOpen(false)}>
              {tr("Cancel")}
            </button>
            <button type="submit" className="btn btn-primary" disabled={availableVehicles.length === 0 || availableDrivers.length === 0}>
              {tr("Confirm Dispatch Schedule")}
            </button>
          </div>
        </form>
      </Modal>

      {/* Complete Trip Modal */}
      {weighTrip && <WeighbridgeModal trip={weighTrip} canDelete canSetTime onClose={() => setWeighTrip(null)} onChanged={fetchTrips} />}
      {linkTrip && <TrackingLinkModal trip={linkTrip} onClose={() => setLinkTrip(null)} onChanged={fetchTrips} />}

      <Modal
        isOpen={completeModalOpen}
        onClose={() => setCompleteModalOpen(false)}
        title={tr('Complete Delivery: {id}', { id: activeTripToComplete?.tripId })}
        maxWidth="500px"
      >
        {actionError && (
          <div style={{ padding: '0.75rem', backgroundColor: 'rgba(244, 63, 94, 0.15)', color: 'var(--text-danger)', marginBottom: '1rem', borderRadius: 'var(--radius-md)' }}>
            {tr(actionError)}
          </div>
        )}

        <form onSubmit={handleCompleteSubmit}>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
            {tr("Completing this trip will record final odometer distance, release the vehicle ({v}) and return the driver ({d}) to AVAILABLE status.", { v: activeTripToComplete?.vehicle?.registrationNumber, d: activeTripToComplete?.driver?.name })}
          </p>

          <div className="form-group">
            <label className="form-label">{tr("Actual Arrival Date & Time")}</label>
            <input
              type="datetime-local"
              className="form-control"
              value={completeData.actualEndDate}
              onChange={(e) => setCompleteData({ ...completeData, actualEndDate: e.target.value })}
              required
            />
          </div>

          <div className="grid-cols-2" style={{ gap: '0.75rem' }}>
            <div className="form-group">
              <label className="form-label">{tr("Total Fuel Used (Liters)")}</label>
              <input
                type="number"
                className="form-control"
                value={completeData.fuelUsed}
                onChange={(e) => setCompleteData({ ...completeData, fuelUsed: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">{tr("Trip Incidental Expenses (₮)")}</label>
              <input
                type="number"
                className="form-control"
                value={completeData.tripExpense}
                onChange={(e) => setCompleteData({ ...completeData, tripExpense: e.target.value })}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.25rem' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setCompleteModalOpen(false)}>
              {tr("Cancel")}
            </button>
            <button type="submit" className="btn btn-primary" style={{ backgroundColor: 'var(--accent-emerald)' }}>
              {tr("Confirm Trip Completion")}
            </button>
          </div>
        </form>
      </Modal>

      <LocationPicker
        isOpen={picking !== null}
        onClose={() => setPicking(null)}
        onPick={placePicked}
        letter={picking === 'destination' ? 'B' : 'A'}
        title={picking === 'destination' ? tr('Choose the destination on the map') : tr('Choose the origin on the map')}
        initial={picking ? formData[`${picking}Point`] : null}
      />

      {/* View Trip Details Modal */}
      {selectedTripDetails && (
        <Modal
          isOpen={!!selectedTripDetails}
          onClose={() => setSelectedTripDetails(null)}
          title={tr('Trip Details: {id}', { id: selectedTripDetails.tripId })}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', fontSize: '0.875rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'var(--bg-secondary)', padding: '1rem', borderRadius: 'var(--radius-md)' }}>
              <div>
                <span className={`badge badge-${selectedTripDetails.status.toLowerCase().replace(' ', '-')}`}>
                  {tr(selectedTripDetails.status)}
                </span>
                <div style={{ fontSize: '1.1rem', fontWeight: 700, marginTop: '0.35rem' }}>
                  {selectedTripDetails.source} ➔ {selectedTripDetails.destination}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--accent-cyan)' }}>
                  {selectedTripDetails.distance} {tr("km")}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{tr("Corridor Length")}</div>
              </div>
            </div>

            {(selectedTripDetails.sourcePoint || selectedTripDetails.destinationPoint) && (
              <TripMap trip={selectedTripDetails} />
            )}

            <div className="grid-cols-2" style={{ gap: '1rem' }}>
              <div style={{ padding: '0.85rem', backgroundColor: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>{tr("ASSIGNED RIG")}</div>
                <strong>{selectedTripDetails.vehicle?.registrationNumber || tr("Vehicle")}</strong>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  {selectedTripDetails.vehicle?.brand} {selectedTripDetails.vehicle?.model}
                </div>
              </div>

              <div style={{ padding: '0.85rem', backgroundColor: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>{tr("COMMERCIAL DRIVER")}</div>
                <strong>{selectedTripDetails.driver?.name || tr("Driver")}</strong>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  {tr("Phone:")} {selectedTripDetails.driver?.phone || 'N/A'}
                </div>
              </div>
            </div>

            <div className="grid-cols-2" style={{ gap: '1rem' }}>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>{tr("DEPARTURE DATE")}</div>
                <div>{new Date(selectedTripDetails.startDate).toLocaleString()}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>{tr("EXPECTED ARRIVAL")}</div>
                <div>{new Date(selectedTripDetails.expectedEndDate).toLocaleString()}</div>
              </div>
            </div>

            {selectedTripDetails.notes && (
              <div style={{ padding: '0.75rem', backgroundColor: 'var(--overlay)', borderRadius: 'var(--radius-md)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem', marginBottom: '2px' }}>{tr("TRIP NOTES")}</div>
                <p>{selectedTripDetails.notes}</p>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
              <button className="btn btn-secondary" onClick={() => setSelectedTripDetails(null)}>
                {tr("Close")}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
