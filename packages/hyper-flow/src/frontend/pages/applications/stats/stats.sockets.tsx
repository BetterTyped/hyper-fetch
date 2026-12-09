import { Hash, Unplug } from "lucide-react";
import { useMemo } from "react";

import { getSocketLabel, getTopicRows, socketStatusLooks } from "../sockets/sockets.utils";
import { Panel, PanelEmpty, ShareBar, StatsCell, StatsRow, StatsTable } from "./stats.kit";
import { toWidth } from "./stats.utils";
import type { StripKpi } from "@/components/module/kpi-strip";
import { KpiStrip } from "@/components/module/kpi-strip";
import { Dash, StatusGlyph, toneColors } from "@/components/module/status";
import { formatCount, formatPercent, getBuckets } from "@/pages/dashboard/applications/pulse.utils";
import { TrafficChart } from "@/pages/dashboard/applications/traffic-chart";
import { useSocketsStore } from "@/store/applications/sockets.store";
import { formatSize } from "@/utils/size.utils";

/** The topics shown in the ranking, the busiest first. */
const TOP_TOPICS = 8;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const sum = <T,>(items: T[], pick: (item: T) => number) => items.reduce((total, item) => total + pick(item), 0);

/** The realtime side of the app: its connections, what went over them and which topics are the busiest. */
export const StatsSockets = ({ name, now }: { name: string; now: number }) => {
  const app = useSocketsStore((state) => state.applications[name]);
  const sockets = useMemo(() => Object.values(app?.sockets ?? {}), [app?.sockets]);
  const messages = app?.messages;

  const received = sum(sockets, (socket) => socket.received);
  const sent = sum(sockets, (socket) => socket.sent);
  const failed = sum(sockets, (socket) => socket.failed);
  const errors = sum(sockets, (socket) => socket.errors);
  const connected = sockets.filter((socket) => socket.status === "connected").length;
  const reconnects = sum(sockets, (socket) => socket.reconnectAttempts);

  const traffic = useMemo(() => {
    const timestamps = (kinds: string[]) =>
      (messages ?? []).filter((message) => kinds.includes(message.kind)).map((message) => message.timestamp);
    return [
      { name: "Failed", color: toneColors.err, values: getBuckets(timestamps(["failed", "error"]), now) },
      { name: "Sent", color: toneColors.violet, values: getBuckets(timestamps(["sent"]), now) },
      { name: "Received", color: toneColors.info, values: getBuckets(timestamps(["received"]), now) },
    ];
  }, [messages, now]);

  const topics = useMemo(
    () => getTopicRows(sockets).toSorted((a, b) => b.received + b.sent - (a.received + a.sent)),
    [sockets],
  );
  const busiest = topics[0] ? topics[0].received + topics[0].sent : 0;
  const traffickedTotal = received + sent;

  const kpis: StripKpi[] = [
    {
      label: "Connections",
      value: sockets.length,
      tone: connected ? "ok" : undefined,
      note: sockets.length > 0 ? `${connected} connected` : "No sockets yet",
    },
    {
      label: "Received",
      value: formatCount(received),
      note: `${formatSize(sum(sockets, (socket) => socket.bytesReceived))} of data`,
    },
    {
      label: "Sent",
      value: formatCount(sent),
      note: `${formatSize(sum(sockets, (socket) => socket.bytesSent))} of data`,
    },
    {
      label: "Failed sends",
      value: failed,
      tone: failed ? "err" : undefined,
      note: failed ? `${formatPercent(failed, sent + failed)} of sends` : "None so far",
    },
    {
      label: "Errors",
      value: errors,
      tone: errors ? "err" : undefined,
      note: reconnects ? `${plural(reconnects, "reconnect attempt")}` : "No reconnects",
    },
    {
      label: "Topics",
      value: new Set(topics.map((topic) => topic.topic)).size,
      note: topics.length > 0 ? `Busiest: ${topics[0].topic}` : "None yet",
    },
  ];

  return (
    <div className="flex flex-col gap-3" data-testid="stats-sockets">
      <KpiStrip label="Socket totals" items={kpis} />
      <TrafficChart title="Messages" unit="messages" series={traffic} />

      <div className="grid gap-3 @[980px]/stats:grid-cols-[minmax(0,6fr)_minmax(0,6fr)]">
        <Panel title="Topics" hint={topics.length > 0 ? `${topics.length} · by messages` : undefined}>
          {topics.length === 0 ? (
            <PanelEmpty icon={Hash} title="No topics yet">
              Topics are ranked here once a socket receives or sends a message.
            </PanelEmpty>
          ) : (
            <StatsTable
              label="Topics by messages"
              columns={[
                { label: "Topic" },
                { label: "Share", width: "28%" },
                { label: "Received", align: "right", width: "68px" },
                { label: "Sent", align: "right", width: "52px" },
              ]}
            >
              {topics.slice(0, TOP_TOPICS).map((topic) => (
                <StatsRow key={topic.key}>
                  <StatsCell className="font-mono text-xs text-zinc-200">
                    <span title={topic.topic}>{topic.topic}</span>
                  </StatsCell>
                  <StatsCell>
                    <span className="flex items-center gap-2.5">
                      <ShareBar value={toWidth(topic.received + topic.sent, busiest)} className="flex-1" />
                      <span className="w-10 text-right text-[11px] text-zinc-500">
                        {formatPercent(topic.received + topic.sent, traffickedTotal)}
                      </span>
                    </span>
                  </StatsCell>
                  <StatsCell align="right" className="text-zinc-100">
                    {topic.received || <Dash />}
                  </StatsCell>
                  <StatsCell align="right">{topic.sent || <Dash />}</StatsCell>
                </StatsRow>
              ))}
            </StatsTable>
          )}
          {topics.length > TOP_TOPICS && (
            <p className="mt-2.5 text-[11px] text-zinc-600">
              {plural(topics.length - TOP_TOPICS, "more topic")} with fewer messages
            </p>
          )}
        </Panel>

        <Panel title="Connections" hint={sockets.length > 0 ? `${sockets.length}` : undefined}>
          {sockets.length === 0 ? (
            <PanelEmpty icon={Unplug} title="No sockets yet">
              Pass your sockets to the devtools plugin to see them here.
            </PanelEmpty>
          ) : (
            <StatsTable
              label="Connections"
              columns={[
                { label: "Socket" },
                { label: "In", align: "right", width: "52px" },
                { label: "Out", align: "right", width: "52px" },
                { label: "Failed", align: "right", width: "52px" },
                { label: "Data", align: "right", width: "112px" },
              ]}
            >
              {sockets.map((socket) => (
                <StatsRow key={socket.id}>
                  <StatsCell>
                    <span className="flex min-w-0 items-center gap-2">
                      <StatusGlyph status={socketStatusLooks[socket.status]} />
                      <span className="truncate font-mono text-xs text-zinc-200" title={socket.url}>
                        {getSocketLabel(socket)}
                      </span>
                    </span>
                  </StatsCell>
                  <StatsCell align="right" className="text-zinc-100">
                    {socket.received}
                  </StatsCell>
                  <StatsCell align="right">{socket.sent}</StatsCell>
                  <StatsCell align="right">
                    {socket.failed + socket.errors ? (
                      <span className="text-red-400">{socket.failed + socket.errors}</span>
                    ) : (
                      <Dash />
                    )}
                  </StatsCell>
                  <StatsCell align="right" className="text-[11.5px] text-zinc-500">
                    ↓ {formatSize(socket.bytesReceived)} · ↑ {formatSize(socket.bytesSent)}
                  </StatsCell>
                </StatsRow>
              ))}
            </StatsTable>
          )}
        </Panel>
      </div>
    </div>
  );
};
