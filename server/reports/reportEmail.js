import { translate } from '../utils/serverI18n.js';

// The text of the scheduled GPS report email, built from buildGpsReport() data.


const hmIn = (t) => (min) => (min >= 60 ? t('{h} h {m} min', { h: Math.floor(min / 60), m: Math.round(min % 60) }) : t('{m} min', { m: Math.round(min) }));
const money = (n) => `${Math.round(n).toLocaleString('en-US')} ₮`;

export function renderReportEmail({ org, report, frequency, label, lang }) {
  const t = (text, params) => translate(lang, text, params);
  const hm = hmIn(t);
  const s = report.summary;
  const title = t(frequency === 'daily' ? 'Daily GPS report' : 'Weekly GPS report');
  const limit = org?.settings?.speedLimitKmh || 0;

  const lines = [`${title}: ${label}`, org.name, ''];
  lines.push(t('Distance: {km} km, trips: {trips}', { km: s.distanceKm, trips: s.tripCount }));
  lines.push(t('Vehicles with data: {active} of {total}', { active: s.activeVehicles, total: s.vehicles }));
  lines.push(t('Driving time: {time}', { time: hm(s.drivingMin) }));
  lines.push(
    t('Idling: {time} ({pct}% of the engine-on time), about {liters} litres of fuel', { time: hm(s.idleMin), pct: s.idlePercent, liters: s.idleFuelLiters }) +
      (s.idleFuelCost ? ` (${money(s.idleFuelCost)})` : '')
  );
  if (s.sensorVehicles > 0) {
    lines.push(
      t('Fuel by tank sensors ({count} vehicles): burnt {burnt} l, refuelled {refuel} l, drained {drain} l', {
        count: s.sensorVehicles, burnt: s.sensorConsumedL, refuel: s.sensorRefuelL, drain: s.sensorDrainL
      })
    );
    const drained = report.rows.filter((r) => r.fuelSensor?.drainCount > 0).sort((a, b) => b.fuelSensor.drainL - a.fuelSensor.drainL).slice(0, 5);
    if (drained.length > 0) {
      lines.push(`${t('Possible fuel drain')}:`);
      drained.forEach((r) => lines.push(`- ${r.registrationNumber}: ${r.fuelSensor.drainL} l (${r.fuelSensor.drainCount}×)`));
    }
  }
  if (limit > 0) lines.push(t('Over the speed limit of {limit} km/h: {time}', { limit, time: hm(s.speedingMin) }));
  lines.push(t('Harsh braking: {brake}, harsh acceleration: {accel}', { brake: s.harshBrake, accel: s.harshAccel }));
  if (s.avgScore !== null) lines.push(t('Fleet driving score: {score} ({grade})', { score: s.avgScore, grade: s.avgGrade }));

  // who needs attention: the lowest scores first (drivers with a name only)
  const worst = report.drivers
    .filter((d) => d.score !== null && d.name)
    .sort((a, b) => a.score - b.score)
    .slice(0, 5)
    .filter((d) => d.score < 90);
  if (worst.length > 0) {
    lines.push('', `${t('Drivers who need attention')}:`);
    worst.forEach((d, i) =>
      lines.push(
        `${i + 1}. ${d.name}: ${d.score} (${d.grade}), ` +
          t('speeding {speeding} min, harsh events {harsh}, idling {idle}%', { speeding: Math.round(d.speedingMin), harsh: d.harshBrake + d.harshAccel, idle: Math.round(d.idlePercent) })
      )
    );
  }

  const idlers = report.rows
    .filter((r) => r.idleMin >= 30)
    .sort((a, b) => b.idleMin - a.idleMin)
    .slice(0, 3);
  if (idlers.length > 0) {
    lines.push('', `${t('Most idling vehicles')}:`);
    idlers.forEach((r, i) => lines.push(`${i + 1}. ${r.registrationNumber}: ${hm(r.idleMin)} (${r.idlePercent}%)`));
  }

  const silent = report.rows.filter((r) => r.pointCount === 0).map((r) => r.registrationNumber);
  if (silent.length > 0) lines.push('', `${t('No GPS data in this period')}: ${silent.slice(0, 15).join(', ')}${silent.length > 15 ? ' …' : ''}`);

  if (process.env.APP_BASE_URL) lines.push('', `Hutuch GPS: ${process.env.APP_BASE_URL}`);
  lines.push('', t('You receive this report because the scheduled GPS report is turned on for your organization in Hutuch GPS.'));

  return { subject: `[Hutuch GPS] ${title}: ${label}`.replace(/[\r\n]+/g, ' ').slice(0, 150), text: lines.join('\n') };
}
