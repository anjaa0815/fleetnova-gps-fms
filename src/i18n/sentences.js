// Finished English sentences with values already filled in: server errors, and notifications stored
// without a titleKey/messageKey. The template is the dictionary key; a more specific one goes first.
export const SENTENCES = [
  'Vehicle {vehicle} insurance expired {days} days ago!',
  'Vehicle {vehicle} insurance expires in {days} days.',
  'Vehicle {vehicle} RC expired {days} days ago!',
  'Vehicle {vehicle} registration expires in {days} days.',
  'Driver {name} ({license}) commercial license expired {days} days ago!',
  'Driver {name} ({license}) commercial license expires in {days} days.',
  'Trip {tripId} scheduled: {vehicle} assigned to {name} ({source} -> {destination})',
  'Trip {tripId} has departed for {destination}',
  'Trip {tripId} arrived successfully at {destination} ({km} km).',
  '{type} booked for {vehicle} at {place} (₮{cost})',
  'Vehicle {vehicle} is currently under Maintenance and cannot be assigned to a trip.',
  'Vehicle {vehicle} is currently on another active trip.',
  'Vehicle {vehicle} is inactive and cannot be scheduled.',
  'Driver {name} is marked as Inactive and cannot be assigned.',
  'Driver {name} is already assigned to active trip {tripId}.',
  'Cannot start a trip that is already {status}',
  'Fuel refill {liters}L ({fuelType}) at {place}',
  'Fuel refill {liters}L ({fuelType})',
  '{type}: {description} at {place}',
  'Request failed with status {status}'
];

const PATTERNS = SENTENCES.map((template) => {
  const names = [];
  const source = template
    .split(/\{(\w+)\}/)
    .map((part, i) => {
      if (i % 2 === 0) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      names.push(part);
      return '(.*?)';
    })
    .join('');
  return { template, names, regex: new RegExp(`^${source}$`, 's') };
});

// The translated sentence, or undefined when the text is not one of the known sentences.
export function translateSentence(text, dictionary) {
  if (typeof text !== 'string') return undefined;
  for (const { template, names, regex } of PATTERNS) {
    const match = dictionary[template] && regex.exec(text);
    if (match) {
      const values = Object.fromEntries(names.map((name, i) => [name, dictionary[match[i + 1]] ?? match[i + 1]]));
      // "{type}: ..." also fits text a person typed; only our own maintenance types count
      if (template.startsWith('{type}') && !dictionary[match[1]]) continue;
      return dictionary[template].replace(/\{(\w+)\}/g, (_, name) => values[name]);
    }
  }
  return undefined;
}
