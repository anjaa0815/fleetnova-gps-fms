// Calendar maths for the scheduled GPS report: which period a report covers and whether one is due.
// A "report day" starts at SEND_HOUR local time, so a report is due as soon as the day has turned over and its
// key differs from the one already sent. Keys: d:<date> for daily, w:<monday> for weekly.

const TZ = process.env.ALERT_TIME_ZONE || 'Asia/Ulaanbaatar';
const SEND_HOUR = process.env.REPORT_SEND_HOUR !== undefined ? Number(process.env.REPORT_SEND_HOUR) : 8;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  weekday: 'short',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit'
});

function localParts(ms) {
  const p = Object.fromEntries(formatter.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), weekday: WEEKDAYS.indexOf(p.weekday), wall: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) };
}

// UTC instant of local midnight of a calendar day (y, m, d may overflow: day 0 is the day before)
function startOfLocalDay(y, m, d) {
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - (localParts(guess).wall - guess);
  t = guess - (localParts(t).wall - t);
  return t;
}

const ymd = (y, m, d) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.toISOString().slice(0, 10);
};

// The period a report sent "now" covers, and the key that says it has been sent
export function periodFor(frequency, now = Date.now()) {
  const { y, m, d, weekday } = localParts(now - SEND_HOUR * HOUR_MS);
  if (frequency === 'daily') {
    return {
      key: `d:${ymd(y, m, d)}`,
      from: new Date(startOfLocalDay(y, m, d - 1)),
      to: new Date(startOfLocalDay(y, m, d)),
      label: ymd(y, m, d - 1)
    };
  }
  const mondayD = d - weekday;
  return {
    key: `w:${ymd(y, m, mondayD)}`,
    from: new Date(startOfLocalDay(y, m, mondayD - 7)),
    to: new Date(startOfLocalDay(y, m, mondayD)),
    label: `${ymd(y, m, mondayD - 7)} – ${ymd(y, m, mondayD - 1)}`
  };
}

export const currentReportKey = (frequency, now = Date.now()) => periodFor(frequency, now).key;

// A scheduled report is due when it is switched on and the period that just ended has not been sent yet
export const isReportDue = (report, now = Date.now()) =>
  Boolean(report?.enabled) && report.lastSentKey !== periodFor(report.frequency === 'daily' ? 'daily' : 'weekly', now).key;
