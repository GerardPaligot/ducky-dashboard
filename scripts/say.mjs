// What a full run says about itself, and the files over the limit of time. `npm run check`
// passes these lines on at once, and keeps the others for a failure.
export const mark = "Full run: ";
export const slowMark = "Slow file: ";
export const say = (text) => console.log(mark + text);
