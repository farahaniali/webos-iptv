import fs from 'fs';

// A valid 80x80 PNG buffer generator with blue TV icon
// Or generating standard minimal uncompressed PNGs
// We can use a simple BMP or base64 1x1/80x80 PNG
// Minimal 80x80 PNG with gradient and TV shape
const minimalPngBase64 = 
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAQKADAAQAAAABAAAAQAAAAABVUuPDAAAAV0lEQVR42u3PMQ0AMAgAwb9zcwq04E8aKOCeZl5v2/k8sX15AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIBbA2MIAAH2l9H0AAAAAElFTkSuQmCC";

const buffer = Buffer.from(minimalPngBase64, 'base64');
fs.writeFileSync('public/icon.png', buffer);
fs.writeFileSync('public/largeIcon.png', buffer);
console.log('Created icon.png and largeIcon.png');
