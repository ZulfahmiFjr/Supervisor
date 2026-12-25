export const MathUtils = {
    map: (value, start1, stop1, start2, stop2) => start2 + (stop2 - start2) * ((value - start1) / (stop1 - start1)),

    dist: (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1),

    clamp: (val, min, max) => Math.min(Math.max(val, min), max),

    mod: (n, m) => ((n % m) + m) % m,

    lerp: (a, b, t) => a + (b - a) * t,

    rgba: (r, g, b, a = 1) => `rgba(${r},${g},${b},${a})`
};
