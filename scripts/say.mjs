// What a full run says about itself. `npm run check` passes these lines on at once, and
// keeps the others for a failure.
export const mark = "Full run: ";
export const say = (text) => console.log(mark + text);
