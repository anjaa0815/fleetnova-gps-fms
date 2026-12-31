import React, { useState, useEffect } from 'react';
import {
  Truck,
  ArrowLeft,
  Calendar,
  AlertTriangle,
  Fuel,
  Wrench,
  Receipt,
  Navigation,
  ShieldCheck,
  User,
  Clock,
  CheckCircle2,
  MapPin
} from 'lucide-react';
import Loading from '../components/Loading.jsx';
import StatCard from '../components/StatCard.jsx';
import VehicleLocationModal from '../components/VehicleLocationModal.jsx';
import { vehicleApi } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useT } from '../i18n/LanguageContext.jsx';

export default function VehicleDetails({ vehicleId, onBack }) {
  const { tr } = useT();
  const { role } = useAuth();
  const canTrack = role === 'admin' || role === 'fleet_manager'; // drivers are not allowed to read live positions
  const [showLocation, setShowLocation] = useState(false);
  const [vehicle, setVehicle] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('overview'); // overview, trips, fuel, maintenance, expenses

  useEffect(() => {
    const fetchDetails = async () => {
      setLoading(true);
      try {
        const res = await vehicleApi.getById(vehicleId);
        if (res.success) {
          setVehicle(res.data);
        }
      } catch (err) {
        setError(tr(err.message || 'Failed to load vehicle profile'));
      } finally {
        setLoading(false);
      }
    };
    if (vehicleId) fetchDetails();
  }, [vehicleId]);

  if (loading) {
    return <Loading message={tr("Loading detailed vehicle telematics and service dossier...")} />;
  }

  if (error || !vehicle) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: '3rem' }}>
        <AlertTriangle size={40} color="var(--text-danger)" style={{ margin: '0 auto 1rem auto' }} />
        <h3>{tr("Vehicle Record Not Found")}</h3>
        <p style={{ color: 'var(--text-secondary)', margin: '0.5rem 0 1.5rem 0' }}>{error}</p>
        <button className="btn btn-secondary" onClick={onBack}>
          <ArrowLeft size={16} /> {tr("Back to Vehicles")}
        </button>
      </div>
    );
  }

  const { analytics, warnings = [], trips = [], fuels = [], maintenance = [], expenses = [] } = vehicle;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      {/* Top Header & Back Button */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <button className="btn btn-secondary" onClick={onBack}>
            <ArrowLeft size={16} /> {tr("Back")}
          </button>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <h2 style={{ fontSize: '1.4rem', fontWeight: 800 }}>{vehicle.registrationNumber}</h2>
              <span className={`badge badge-${vehicle.status?.toLowerCase().replace(' ', '-')}`}>
                {tr(vehicle.status)}
              </span>
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              {vehicle.brand} {vehicle.model} • {tr(vehicle.vehicleType)} • {tr(vehicle.fuelType)} • {vehicle.vehicleId}
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
          {canTrack && (
            <button className="btn btn-primary" onClick={() => setShowLocation(true)}>
              <MapPin size={16} /> {tr('Show location')}
            </button>
          )}
          <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            <Clock size={15} /> {tr("Last Service:")} {vehicle.lastServiceDate ? new Date(vehicle.lastServiceDate).toLocaleDateString() : 'N/A'}
          </span>
        </div>
      </div>

      {/* Warnings & Expiry Alerts */}
      {warnings.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {warnings.map((w, idx) => (
            <div
              key={idx}
              style={{
                padding: '0.85rem 1.25rem',
                borderRadius: 'var(--radius-md)',
                backgroundColor: w.type === 'danger' ? 'rgba(244, 63, 94, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                border: w.type === 'danger' ? '1px solid rgba(244, 63, 94, 0.3)' : '1px solid rgba(245, 158, 11, 0.3)',
                color: w.type === 'danger' ? 'var(--text-danger)' : 'var(--text-warning)',
                fontSize: '0.875rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.75rem',
                fontWeight: 600
              }}
            >
              <AlertTriangle size={18} />
              <span>{tr(w.message, w.params)}</span>
            </div>
          ))}
        </div>
      )}

      {/* Key Metric KPI Cards */}
      <div className="grid-cols-4">
        <StatCard
          title={tr("Total Trips Run")}
          value={analytics?.totalTrips || 0}
          subtext={tr('{a} km logged', { a: analytics?.totalDistance?.toLocaleString() || 0 })}
          icon={Navigation}
          color="var(--text-info)"
          {...(canTrack ? { onIconClick: () => setShowLocation(true), iconTitle: tr('Show location') } : {})}
        />
        <StatCard
          title={tr("Fuel Consumed")}
          value={`${analytics?.totalFuelUsed || 0} ${tr('L')}`}
          subtext={tr('₮{a} spent', { a: analytics?.totalFuelCost?.toLocaleString() || 0 })}
          icon={Fuel}
          color="var(--accent-cyan)"
        />
        <StatCard
          title={tr("Maintenance Cost")}
          value={`₮${analytics?.totalMaintenanceCost?.toLocaleString() || 0}`}
          subtext={tr('{a} service logs', { a: maintenance.length })}
          icon={Wrench}
          color="var(--accent-amber)"
        />
        <StatCard
          title={tr("Total Operating Cost")}
          value={`₮${analytics?.totalExpenses?.toLocaleString() || 0}`}
          subtext={tr("Fuel + Repair + Tolls")}
          icon={Receipt}
          color="var(--accent-purple)"
        />
      </div>

      {/* Tabs navigation */}
      <div
        style={{
          display: 'flex',
          gap: '0.5rem',
          borderBottom: '1px solid var(--border-subtle)',
          paddingBottom: '0.5rem'
        }}
      >
        {['overview', 'trips', 'fuel', 'maintenance', 'expenses'].map((tab) => (
          <button
            key={tab}
            className={`btn btn-sm ${activeTab === tab ? 'btn-primary' : 'btn-secondary'}`}
            style={{ textTransform: 'capitalize' }}
            onClick={() => setActiveTab(tab)}
          >
            {tr(`${tab} History`)}
          </button>
        ))}
      </div>

      {/* Tab 1: Overview */}
      {activeTab === 'overview' && (
        <div className="grid-cols-2">
          {/* Technical Specifications */}
          <div className="card">
            <h3 className="card-title" style={{ marginBottom: '1rem' }}>
              <Truck size={18} color="var(--primary)" /> {tr("Technical & Registration Details")}
            </h3>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem', fontSize: '0.85rem' }}>
              <div>
                <div style={{ color: 'var(--text-muted)' }}>{tr("REGISTRATION NUMBER")}</div>
                <div style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--text-primary)' }}>{vehicle.registrationNumber}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)' }}>{tr("VEHICLE ID")}</div>
                <div style={{ fontWeight: 600 }}>{vehicle.vehicleId}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)' }}>{tr("BRAND & MODEL")}</div>
                <div style={{ fontWeight: 600 }}>{vehicle.brand} {vehicle.model}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)' }}>{tr("MANUFACTURING YEAR")}</div>
                <div style={{ fontWeight: 600 }}>{vehicle.manufacturingYear}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)' }}>{tr("FUEL TYPE")}</div>
                <div style={{ fontWeight: 600, color: 'var(--accent-cyan)' }}>{tr(vehicle.fuelType)}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)' }}>{tr("TANK / BATTERY CAPACITY")}</div>
                <div style={{ fontWeight: 600 }}>{vehicle.fuelCapacity} {tr("L / Units")}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)' }}>{tr("CURRENT ODOMETER")}</div>
                <div style={{ fontWeight: 600 }}>{vehicle.currentMileage?.toLocaleString()} {tr("km")}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)' }}>{tr("ACQUISITION DATE")}</div>
                <div style={{ fontWeight: 600 }}>{vehicle.purchaseDate ? new Date(vehicle.purchaseDate).toLocaleDateString() : 'N/A'}</div>
              </div>
            </div>

            {vehicle.notes && (
              <div style={{ marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--border-subtle)', fontSize: '0.825rem' }}>
                <div style={{ color: 'var(--text-muted)', marginBottom: '0.25rem' }}>{tr("OPERATIONAL NOTES")}</div>
                <p style={{ color: 'var(--text-secondary)' }}>{vehicle.notes}</p>
              </div>
            )}
          </div>

          {/* Compliance & Driver Assignment */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            {/* Driver Assignment Card */}
            <div className="card">
              <h3 className="card-title" style={{ marginBottom: '0.75rem' }}>
                <User size={18} color="var(--accent-emerald)" /> {tr("Assigned Commercial Driver")}
              </h3>
              {vehicle.assignedDriver ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', backgroundColor: 'var(--bg-secondary)', padding: '1rem', borderRadius: 'var(--radius-md)' }}>
                  <div className="user-avatar-circle" style={{ width: '42px', height: '42px', fontSize: '1rem' }}>
                    {vehicle.assignedDriver.name?.charAt(0)}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{vehicle.assignedDriver.name}</div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      {tr("Phone:")} {vehicle.assignedDriver.phone} {tr("• License:")} {vehicle.assignedDriver.licenseNumber}
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ padding: '1rem', textAlign: 'center', color: 'var(--text-muted)', backgroundColor: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)' }}>
                  {tr("No driver currently assigned to this vehicle")}
                </div>
              )}
            </div>

            {/* Document Compliance Card */}
            <div className="card">
              <h3 className="card-title" style={{ marginBottom: '0.75rem' }}>
                <ShieldCheck size={18} color="var(--primary)" /> {tr("Regulatory Document Expiry")}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', fontSize: '0.85rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.5rem 0', borderBottom: '1px solid var(--border-subtle)' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>{tr("Comprehensive Insurance:")}</span>
                  <strong>{vehicle.insuranceExpiry ? new Date(vehicle.insuranceExpiry).toLocaleDateString() : 'N/A'}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.5rem 0', borderBottom: '1px solid var(--border-subtle)' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>{tr("Registration Certificate (RC):")}</span>
                  <strong>{vehicle.registrationExpiry ? new Date(vehicle.registrationExpiry).toLocaleDateString() : 'N/A'}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.5rem 0' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>{tr("Next Scheduled Service:")}</span>
                  <strong>{vehicle.nextServiceDate ? new Date(vehicle.nextServiceDate).toLocaleDateString() : 'N/A'}</strong>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Trips */}
      {activeTab === 'trips' && (
        <div className="card">
          <h3 className="card-title" style={{ marginBottom: '1rem' }}>{tr("Dispatched Deliveries")}</h3>
          {trips.length === 0 ? (
            <p style={{ color: 'var(--text-muted)' }}>{tr("No trip records associated with this vehicle.")}</p>
          ) : (
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{tr("Trip ID")}</th>
                    <th>{tr("Route")}</th>
                    <th>{tr("Distance")}</th>
                    <th>{tr("Start Date")}</th>
                    <th>{tr("Status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {trips.map((t) => (
                    <tr key={t._id}>
                      <td><strong>{t.tripId}</strong></td>
                      <td>{t.source} ➔ {t.destination}</td>
                      <td>{t.distance} {tr("km")}</td>
                      <td>{new Date(t.startDate).toLocaleDateString()}</td>
                      <td><span className={`badge badge-${t.status.toLowerCase().replace(' ', '-')}`}>{tr(t.status)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Fuel */}
      {activeTab === 'fuel' && (
        <div className="card">
          <h3 className="card-title" style={{ marginBottom: '1rem' }}>{tr("Fueling History")}</h3>
          {fuels.length === 0 ? (
            <p style={{ color: 'var(--text-muted)' }}>{tr("No fuel records logged for this vehicle.")}</p>
          ) : (
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{tr("Record ID")}</th>
                    <th>{tr("Date")}</th>
                    <th>{tr("Quantity")}</th>
                    <th>{tr("Rate")}</th>
                    <th>{tr("Total Cost")}</th>
                    <th>{tr("Odometer")}</th>
                  </tr>
                </thead>
                <tbody>
                  {fuels.map((f) => (
                    <tr key={f._id}>
                      <td><strong>{f.fuelRecordId}</strong></td>
                      <td>{new Date(f.date).toLocaleDateString()}</td>
                      <td>{f.quantity} {tr('L')}</td>
                      <td>₮{f.pricePerLiter}</td>
                      <td><strong>₮{f.totalCost?.toLocaleString()}</strong></td>
                      <td>{f.odometerReading?.toLocaleString()} {tr("km")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Maintenance */}
      {activeTab === 'maintenance' && (
        <div className="card">
          <h3 className="card-title" style={{ marginBottom: '1rem' }}>{tr("Service & Workshop History")}</h3>
          {maintenance.length === 0 ? (
            <p style={{ color: 'var(--text-muted)' }}>{tr("No maintenance jobs recorded.")}</p>
          ) : (
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{tr("Job ID")}</th>
                    <th>{tr("Type")}</th>
                    <th>{tr("Description")}</th>
                    <th>{tr("Service Date")}</th>
                    <th>{tr("Cost")}</th>
                    <th>{tr("Status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {maintenance.map((m) => (
                    <tr key={m._id}>
                      <td><strong>{m.maintenanceId}</strong></td>
                      <td>{tr(m.maintenanceType)}</td>
                      <td>{m.description}</td>
                      <td>{new Date(m.serviceDate).toLocaleDateString()}</td>
                      <td><strong>₮{m.cost?.toLocaleString()}</strong></td>
                      <td><span className={`badge badge-${m.status.toLowerCase().replace(' ', '-')}`}>{tr(m.status)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Expenses */}
      {activeTab === 'expenses' && (
        <div className="card">
          <h3 className="card-title" style={{ marginBottom: '1rem' }}>{tr("Operating Expenses Ledger")}</h3>
          {expenses.length === 0 ? (
            <p style={{ color: 'var(--text-muted)' }}>{tr("No expenses recorded for this vehicle.")}</p>
          ) : (
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{tr("Expense ID")}</th>
                    <th>{tr("Category")}</th>
                    <th>{tr("Description")}</th>
                    <th>{tr("Date")}</th>
                    <th>{tr("Amount")}</th>
                    <th>{tr("Payment Method")}</th>
                  </tr>
                </thead>
                <tbody>
                  {expenses.map((e) => (
                    <tr key={e._id}>
                      <td><strong>{e.expenseId}</strong></td>
                      <td><span className="badge badge-ontrip">{tr(e.category)}</span></td>
                      <td>{tr(e.description)}</td>
                      <td>{new Date(e.date).toLocaleDateString()}</td>
                      <td><strong>₮{e.amount?.toLocaleString()}</strong></td>
                      <td>{tr(e.paymentMethod)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {canTrack && <VehicleLocationModal isOpen={showLocation} onClose={() => setShowLocation(false)} vehicle={vehicle} />}
    </div>
  );
}
