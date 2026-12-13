import { DataEngine } from '../models/dataEngine.js';

// A driver's login (User, role 'driver') is linked to the Driver record by e-mail.
// Must run inside the organization's tenant context. Returns null when no Driver record matches.
export async function driverProfileOf(user) {
  const email = String(user?.email || '').trim().toLowerCase();
  if (!email) return null;
  const drivers = await DataEngine.find('drivers');
  return drivers.find((d) => String(d.email || '').trim().toLowerCase() === email) || null;
}
