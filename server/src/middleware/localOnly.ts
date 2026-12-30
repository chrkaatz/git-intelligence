import type { NextFunction, Request, Response } from 'express';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

function getHostname(url: string): string | null {
  return URL.parse(url)?.hostname ?? null;
}

/**
 * Refuses requests that do not come from the app itself. The API has no login, so without this
 * every website that is open in the browser could use it. CORS is not enough: it only stops a
 * website from reading the answer, not from sending uploads and other simple requests.
 *
 * ALLOWED_HOSTS adds the names under which the app is opened, separated by commas.
 */
export function localOnly(req: Request, res: Response, next: NextFunction) {
  const allowedHosts = [
    ...LOCAL_HOSTS,
    ...(process.env.ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim().toLowerCase()),
  ].filter(Boolean);
  const isAllowed = (url: string) => allowedHosts.includes(getHostname(url) ?? '');

  const { host, origin } = req.headers;
  // The host is wrong if a website points its own domain name to this computer
  const isHostAllowed = isAllowed(`http://${host}`);
  // Browsers leave out the origin for some requests, like images, but still send Sec-Fetch-Site
  const isOriginAllowed = origin
    ? isAllowed(origin)
    : req.headers['sec-fetch-site'] !== 'cross-site';

  if (!isHostAllowed || !isOriginAllowed) {
    console.warn(`Refused ${req.method} ${req.path} for host ${host}, origin ${origin}`);
    res.status(403).json({
      error: 'Refused: not a local request. Add the host name to ALLOWED_HOSTS to allow it.',
    });
    return;
  }
  next();
}
