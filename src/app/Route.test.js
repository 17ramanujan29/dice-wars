import { describe, expect, it } from "vitest";
import {
  onlineGamePath,
  onlineLobbyPath,
  parseRoute,
  ROUTE_PATHS,
  spectatorGamePath,
} from "./Route.js";

describe("application routes", () => {
  it("parses the main screen paths", () => {
    expect(parseRoute(ROUTE_PATHS.home)).toEqual({ screen: "home" });
    expect(parseRoute(ROUTE_PATHS.localSetup)).toEqual({
      screen: "localSetup",
    });
    expect(parseRoute(ROUTE_PATHS.onlineSetup)).toEqual({
      screen: "onlineSetup",
    });
    expect(parseRoute(ROUTE_PATHS.spectatorRooms)).toEqual({
      screen: "spectatorRooms",
    });
  });

  it("builds and parses room routes without accepting invalid room codes", () => {
    expect(parseRoute(onlineLobbyPath("123456"))).toEqual({
      screen: "onlineLobby",
      roomId: "123456",
    });
    expect(parseRoute(onlineGamePath("123456"))).toEqual({
      screen: "onlineGame",
      roomId: "123456",
    });
    expect(parseRoute(spectatorGamePath("123456"))).toEqual({
      screen: "spectatorGame",
      roomId: "123456",
    });
    expect(parseRoute("/online/game/not-a-room")).toBeNull();
  });
});
