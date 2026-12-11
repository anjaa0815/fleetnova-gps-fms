import React from 'react';
import logoOnDark from '../assets/hutuch-gps-logo.svg';
import logoOnLight from '../assets/hutuch-gps-logo-light.svg';

// The Хөтөч GPS logo (a pin with a navigation arrow and the wordmark). `light` is for light backgrounds
// (dark lettering); the default has white lettering for the dark theme. `width` is the width of the whole logo.
const RATIO = 597 / 120;

export default function HutuchLogo({ width = 150, light = false, style }) {
  return (
    <img
      src={light ? logoOnLight : logoOnDark}
      alt="Хөтөч GPS"
      width={width}
      height={Math.round(width / RATIO)}
      style={{ display: 'block', width, height: 'auto', flexShrink: 0, ...style }}
    />
  );
}
