import { chatRequest } from "../../shared/schema/chats.ts";
import { changeChat } from "../chats.ts";
import { refuse, type Routes } from "../route.ts";

export const chats: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/chats",
    answer(call) {
      const { data } = chatRequest.safeParse(call.value);
      if (!data)
        return refuse(
          400,
          "Check the choices of this conversation, then retry.",
        );
      call.failure =
        "Ducky could not change the conversation of this project. Refresh the page, then try again.";
      return changeChat(ducky, data);
    },
  },
];
