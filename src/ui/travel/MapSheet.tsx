import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { World } from '../../core/world';
import { isCarried, items } from '../../systems/inventory/rules';
import { lightKind, lightView, sunAltitude } from '../../systems/light/model';
import { calendarFor } from '../../systems/time';
import { believed, bearingTo, bearingWord, hoursWords, kmWords, siteName, siteOf } from '../../systems/travel';
import type { Site } from '../../systems/travel';
import { CLIMATE_IDS, climateName, frontAt, frontsNear, groundAt, groundWords, hereWeather, isOutdoors, playerForecast, weatherWords } from '../../systems/weather';
import { capitalize } from '../../systems/tracker';
import { threadPlaces } from '../../systems/threads';
import { Sheet } from '../Drawer';

/**
 * The world map: what the player KNOWS. Seen places and walked roads clear the fog; places only heard of sit inside
 * a dashed circle of doubt; a map item shows what was true when it was drawn. Your own position is a circle of doubt
 * too when you are unsure. Systems in the sky show when you are outdoors and can see them coming.
 */

function knowWords(world: Readonly<World>, s: Site): string {
  if (s.known.level === 'seen') return 'seen with your own eyes';
  if (s.known.level === 'mapped') {
    const m = Object.values(world.geo.maps).find((x) => x.sites[s.placeId]);
    const age = m ? Math.round((world.clock.seconds - m.made) / (365.25 * 86400)) : null;
    return `from ${m ? `a map by ${m.maker}` : 'a map'}${age !== null && age >= 1 ? `, ${age} year${age === 1 ? '' : 's'} old` : ''}`;
  }
  return `by hearsay${s.known.source && s.known.source !== 'told' ? ` (${s.known.source})` : ''}`;
}

export function MapSheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const [zoom, setZoom] = useState(1);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!world) return <Sheet title="Map">No world loaded.</Sheet>;
  const cal = calendarFor(world);
  const me = world.geo.belief;
  const sites = Object.values(world.geo.sites).filter((s) => s.known.level !== 'none' && !s.placeId.startsWith('p-road-'));
  // Thread markers only on places the player knows (sites are on the map only once known).
  const marks = threadPlaces(world);
  const here = siteOf(world, world.player.placeId);
  // Fit everything the player knows, then zoom around themselves.
  let span = 4;
  for (const s of sites) {
    const b = believed(s);
    span = Math.max(span, Math.abs(b.x - me.x) + b.r + 2, Math.abs(b.y - me.y) + b.r + 2);
  }
  span = Math.min(800, span) / zoom;
  const vb = `${me.x - span} ${-me.y - span} ${span * 2} ${span * 2}`;
  const u = span / 50; // one "unit" of line width / text size
  const goal = world.travel.journey?.to;
  const rank = (id: string) => (id === goal ? 0 : id === here?.placeId ? 1 : id.startsWith('p-spot-') ? 3 : 2);
  const labelled: string[] = [];
  for (const s of [...sites].sort((a, b) => rank(a.placeId) - rank(b.placeId))) {
    const b = believed(s);
    const near = labelled.some((o) => Math.hypot(believed(world.geo.sites[o]!).x - b.x, believed(world.geo.sites[o]!).y - b.y) < u * 8);
    if (!near) labelled.push(s.placeId);
  }
  const routes = Object.values(world.geo.routes).filter((r) => r.known.level !== 'none' && world.geo.sites[r.a] && world.geo.sites[r.b]);
  const j = world.travel.journey;
  const onWay = new Set(j ? j.legs.map((l) => l.route) : []);
  const outdoors = isOutdoors(world);
  const daylight = sunAltitude(world.clock.seconds, world.settings.latitude) > -3;
  const clouds = outdoors && (daylight || hereWeather(world).cloud < 0.6) ? frontsNear(world, world.geo.pos.x, world.geo.pos.y, world.clock.seconds, 80).flatMap((f) => {
    if (f.kind === 'high' || f.kind === 'fog') return [];
    const at = frontAt(f, world.clock.seconds);
    if (!at || at.power < 0.25) return [];
    const d = Math.hypot(at.x - world.geo.pos.x, at.y - world.geo.pos.y);
    // Seen from where you stand: the near edge of a system within about 60 km.
    if (d - f.r > 60) return [];
    return [{ id: f.id, x: at.x - world.geo.pos.x + me.x, y: at.y - world.geo.pos.y + me.y, r: f.r, storm: f.kind === 'storm', power: at.power }];
  }) : [];
  const pick = picked ? world.geo.sites[picked] : undefined;
  const w = hereWeather(world);
  const f = playerForecast(world);
  const ground = groundWords(groundAt(world, world.geo.pos.x, world.geo.pos.y, world.clock.seconds), true);
  const light = lightView(world, cal);
  const lamps = items(world).filter((i) => lightKind(i) && isCarried(world, i));
  const hereName = here ? siteName(world, here) : world.player.placeId ? capitalize(world.places[world.player.placeId]?.name ?? '') : '';
  return (
    <Sheet title="Map">
      <div class="iee-map" data-testid="iee-map">
        <svg viewBox={vb} role="img" aria-label="Your map" data-testid="iee-map-svg">
          <defs>
            <mask id="iee-fog-mask">
              <rect x={me.x - span} y={-me.y - span} width={span * 2} height={span * 2} fill="white" />
              {sites
                .filter((s) => s.known.level === 'seen' || s.known.level === 'mapped')
                .map((s) => {
                  const b = believed(s);
                  return <circle key={s.placeId} cx={b.x} cy={-b.y} r={Math.max(2.5, span * 0.08)} fill="black" />;
                })}
              {routes
                .filter((r) => r.known.level === 'seen' || r.known.level === 'mapped')
                .map((r) => {
                  const a = believed(world.geo.sites[r.a]!);
                  const b = believed(world.geo.sites[r.b]!);
                  return <line key={r.id} x1={a.x} y1={-a.y} x2={b.x} y2={-b.y} stroke="black" stroke-width={Math.max(3, span * 0.1)} stroke-linecap="round" />;
                })}
              <circle cx={me.x} cy={-me.y} r={Math.max(2, span * 0.06) + me.r} fill="black" />
            </mask>
          </defs>
          <rect class="iee-map__land" x={me.x - span} y={-me.y - span} width={span * 2} height={span * 2} />
          {routes.map((r) => {
            const a = believed(world.geo.sites[r.a]!);
            const b = believed(world.geo.sites[r.b]!);
            const shown = r.crossing;
            const cx = a.x + (b.x - a.x) * (r.crossing?.at ?? 0.5);
            const cy = a.y + (b.y - a.y) * (r.crossing?.at ?? 0.5);
            return (
              <g key={r.id} class={`iee-map__route iee-map__route--${r.kind}${onWay.has(r.id) ? ' is-way' : ''}`}>
                <line x1={a.x} y1={-a.y} x2={b.x} y2={-b.y} stroke-width={u * (r.kind === 'road' ? 0.8 : 0.5)} stroke-dasharray={r.known.level === 'seen' ? undefined : `${u * 1.5} ${u}`} />
                {shown && <text x={cx} y={-cy} font-size={u * 2.2} text-anchor="middle">{r.known.level === 'seen' && r.crossing!.state === 'gone' ? '✕' : r.crossing!.kind === 'bridge' ? '⌒' : '≈'}</text>}
              </g>
            );
          })}
          <rect class="iee-map__fog" x={me.x - span} y={-me.y - span} width={span * 2} height={span * 2} mask="url(#iee-fog-mask)" />
          {clouds.map((c) => (
            <circle key={c.id} class={`iee-map__cloud${c.storm ? ' is-storm' : ''}`} cx={c.x} cy={-c.y} r={c.r} opacity={Math.min(0.45, 0.15 + c.power * 0.3)} data-testid="iee-map-cloud" />
          ))}
          {sites.map((s) => {
            const b = believed(s);
            const isHere = here?.placeId === s.placeId;
            // Close neighbours share one label: the goal, then where you are, then named places before waypoints.
            const showLabel = labelled.includes(s.placeId);
            return (
              <g key={s.placeId} class={`iee-map__site iee-map__site--${s.known.level}${isHere ? ' is-here' : ''}${j?.to === s.placeId ? ' is-goal' : ''}`} onClick={() => setPicked(s.placeId)} data-testid={`iee-map-site-${s.placeId}`}>
                {b.r > 0 && <circle class="iee-map__doubt" cx={b.x} cy={-b.y} r={b.r} stroke-width={u * 0.3} stroke-dasharray={`${u} ${u}`} />}
                <circle cx={b.x} cy={-b.y} r={u * (s.known.level === 'seen' ? 1.2 : 0.9)} />
                {marks.has(s.placeId) && <rect class="iee-map__thread" x={b.x - u * 2} y={-b.y - u * 2} width={u * 4} height={u * 4} stroke-width={u * 0.4} transform={`rotate(45 ${b.x} ${-b.y})`} data-testid="iee-map-thread" />}
                {showLabel && (
                  <text x={b.x} y={-b.y - u * 2} font-size={u * 2.6} text-anchor="middle">
                    {siteName(world, s)}
                    {s.known.level === 'told' ? ' ?' : ''}
                  </text>
                )}
              </g>
            );
          })}
          {me.r > 0.2 && <circle class="iee-map__doubt iee-map__doubt--me" cx={me.x} cy={-me.y} r={me.r} stroke-width={u * 0.4} data-testid="iee-map-doubt" />}
          <circle class="iee-map__me" cx={me.x} cy={-me.y} r={u * 1.3} data-testid="iee-map-me" />
          <text class="iee-map__north" x={me.x + span * 0.88} y={-me.y - span * 0.82} font-size={u * 3}>
            N↑
          </text>
        </svg>
        <div class="iee-map__zoom">
          <button type="button" class="iee-btn iee-btn--icon" aria-label="Zoom in" onClick={() => setZoom(Math.min(16, zoom * 2))}>
            +
          </button>
          <button type="button" class="iee-btn iee-btn--icon" aria-label="Zoom out" onClick={() => setZoom(Math.max(0.25, zoom / 2))}>
            −
          </button>
        </div>
        <p class="iee-muted iee-map__scale">Across: {kmWords(span * 2)}</p>
      </div>
      {pick && (
        <section class="iee-card" data-testid="iee-map-pick">
          <h3>{siteName(world, pick)}</h3>
          {(() => {
            const b = believed(pick);
            const d = Math.hypot(b.x - me.x, b.y - me.y);
            return (
              <p class="iee-muted">
                {here?.placeId === pick.placeId ? 'You are here.' : `${kmWords(d)} ${bearingWord(bearingTo(me.x, me.y, b.x, b.y))}, ${hoursWords(d * 1.15 / 4.2)}.`} Known {knowWords(world, pick)}.
                {pick.terrain !== 'town' ? ` ${capitalize(pick.terrain)}.` : ''}
                {pick.walled ? ' A walled town: gates shut at night.' : ''}
              </p>
            );
          })()}
          {marks.has(pick.placeId) && <p data-testid="iee-map-pick-thread">Threads: {marks.get(pick.placeId)!.join(', ')}.</p>}
          {here?.placeId !== pick.placeId && (
            <button
              type="button"
              class="iee-btn"
              onClick={() => {
                const r = app.travelTo(pick.placeId);
                setError(r);
                if (!r) setPicked(null);
              }}
              data-testid="iee-map-go"
            >
              Set off for {siteName(world, pick)}
            </button>
          )}
        </section>
      )}
      {error && <p class="iee-hud__warning">{error}</p>}
      <section class="iee-card" data-testid="iee-map-sky">
        <h3>{hereName ? `${capitalize(hereName)}: the sky` : 'The sky'}</h3>
        <p data-testid="iee-weather-now">{capitalize(weatherWords(w))}{outdoors ? '' : ' (outside)'}.</p>
        {ground && outdoors && <p class="iee-muted">{capitalize(ground)}.</p>}
        <p class="iee-muted" data-testid="iee-light-now">Light: {light.level}{light.adjusting ? ', your eyes are still adjusting' : ''}.</p>
        {f.signs.length > 0 && <p data-testid="iee-weather-signs">Signs: {f.signs.join('; ')}.</p>}
        {f.lines.map((l) => (
          <p key={l} data-testid="iee-forecast">
            {l}
          </p>
        ))}
      </section>
      {lamps.length > 0 && (
        <section class="iee-card" data-testid="iee-lights">
          <h3>Lights</h3>
          <ul class="iee-list">
            {lamps.map((i) => {
              const s = world.light.sources[i.id];
              const out = s && s.fuelMin <= 0;
              const kind = lightKind(i);
              return (
                <li key={i.id}>
                  <span>
                    {i.name}
                    {s?.lit ? ` · lit, ${s.fuelMin < 60 ? `${Math.round(s.fuelMin)} min left` : `${Math.round(s.fuelMin / 60)} h left`}` : out ? ' · spent' : ''}
                  </span>
                  {!out && (
                    <button type="button" class="iee-btn" onClick={() => setError(app.toggleLight(i.id))} data-testid={`iee-light-${i.id}`}>
                      {s?.lit ? 'Put out' : 'Light'}
                    </button>
                  )}
                  {(kind === 'lantern' || kind === 'lamp') && (s?.fuelMin ?? 480) < 400 && (
                    <button type="button" class="iee-btn" onClick={() => setError(app.refuelLight(i.id))}>
                      Fill with oil
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <details class="iee-card">
        <summary>Climate of this land</summary>
        <select
          value={world.weather.climate}
          onChange={(e) => setError(app.act([{ type: 'weather.set', payload: { climate: (e.target as HTMLSelectElement).value } }]))}
          data-testid="iee-climate"
        >
          {CLIMATE_IDS.map((id) => (
            <option key={id} value={id}>
              {climateName(id)}
            </option>
          ))}
        </select>
        <p class="iee-muted">The weather follows this climate, the season and fronts moving across the map. Set it once for your world.</p>
      </details>
    </Sheet>
  );
}
