export const ROUTE_PATHS = {
  home: "/",
  localSetup: "/local/setup",
  localGame: "/local/game",
  onlineSetup: "/online/setup",
  spectatorRooms: "/spectate",
};

export function onlineLobbyPath(roomId) {
  return `/online/lobby/${encodeURIComponent(roomId)}`;
}

export function onlineGamePath(roomId) {
  return `/online/game/${encodeURIComponent(roomId)}`;
}

export function spectatorGamePath(roomId) {
  return `/spectate/game/${encodeURIComponent(roomId)}`;
}

export function parseRoute(pathname) {
  const path = pathname.replace(/\/+$/, "") || "/";
  const fixedRoutes = Object.entries(ROUTE_PATHS).find(
    ([, routePath]) => routePath === path,
  );
  if (fixedRoutes) return { screen: fixedRoutes[0] };

  const segments = path.split("/").filter(Boolean);
  if (segments.length !== 3 || !/^[0-9]{6}$/.test(segments[2])) return null;

  let roomId;
  try {
    roomId = decodeURIComponent(segments[2]);
  } catch {
    return null;
  }
  if (!/^[0-9]{6}$/.test(roomId)) return null;

  if (segments[0] === "online" && segments[1] === "lobby") {
    return { screen: "onlineLobby", roomId };
  }
  if (segments[0] === "online" && segments[1] === "game") {
    return { screen: "onlineGame", roomId };
  }
  if (segments[0] === "spectate" && segments[1] === "game") {
    return { screen: "spectatorGame", roomId };
  }
  return null;
}
