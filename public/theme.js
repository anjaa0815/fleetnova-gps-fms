// Sets the saved colour theme before the first paint (a separate file, because the content policy forbids inline scripts).
// Light is the default; src/utils/theme.js does the switching.
try {
  if (localStorage.getItem('hutuch.theme') === 'dark') document.documentElement.dataset.theme = 'dark';
} catch (e) {
  // storage unavailable: light
}
