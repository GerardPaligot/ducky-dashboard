import { screenshotPath } from "../../shared/screenshots.ts";
import { refuse, type Routes } from "../route.ts";

export const screenshots: Routes = ({ images }) => [
  {
    method: "GET",
    path: screenshotPath + ":id",
    answer: ({ params }) =>
      images.image(params.id) ??
      images.video(params.id) ??
      refuse(404, "Ducky does not have this image any more."),
  },
];
