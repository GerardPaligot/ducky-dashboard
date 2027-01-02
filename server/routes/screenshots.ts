import { screenshotPath } from "../../shared/screenshots.ts";
import { refuse, type Routes } from "../route.ts";

export const screenshots: Routes = ({ images }) => [
  {
    method: "GET",
    path: screenshotPath + ":id",
    owned: true,
    answer: ({ params }) =>
      images.image(params.id) ??
      refuse(404, "Ducky does not have this image any more."),
  },
];
