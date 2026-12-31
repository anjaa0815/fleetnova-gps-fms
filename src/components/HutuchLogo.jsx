import React from 'react';
import { useTheme } from '../utils/theme.js';
import logoOnDark from '../assets/hutuch-gps-logo.svg';
import logoOnLight from '../assets/hutuch-gps-logo-light.svg';

// The Хөтөч GPS logo (a pin with a navigation arrow and the wordmark). The lettering follows the theme:
// dark on the light screen, white on the dark one. `width` is the width of the whole logo.
const RATIO = 597 / 120;

export default function HutuchLogo({ width = 150, style }) {
  const light = useTheme() === 'light';
  return (
    <img
      src={light ? logoOnLight : logoOnDark}
      alt="Хөтөч GPS"
      width={width}
      height={Math.round(width / RATIO)}
      style={{ display: 'block', width, maxWidth: '100%', height: 'auto', flexShrink: 0, ...style }}
    />
  );
}
