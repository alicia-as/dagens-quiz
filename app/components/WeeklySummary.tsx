import React, { useEffect, useState } from "react";
import {
  formatDateToYYYYMMDD,
  QUESTIONS_PER_QUIZ,
  tryDateFormats,
} from "../utils";

interface WeeklySummaryResponse {
  startDate: string;
  endDate: string;
  totalSubmissions: number;
  weeklyAverage: number;
  weeklyAverageCorrect?: number | null;
  dailyAverageStats: Record<string, number>;
  dailySubmissionCounts?: Record<string, number>;
  dailyThemes?: Record<string, string>;
}

interface DailyResult {
  date: Date;
  theme?: string;
  user: number | null;
  community: number | null;
}

interface WeeklySummaryProps {
  apiUrl: string;
  currentResult?: { dateKey: string; score: number };
}

type SummaryState =
  | { status: "loading" }
  | { status: "error" }
  | {
      status: "ready";
      period: string;
      days: DailyResult[];
      communityAverage: number | null;
    };

const dateFormat = new Intl.DateTimeFormat("nb-NO", {
  day: "numeric",
  month: "long",
  year: "numeric",
});
const weekdayFormat = new Intl.DateTimeFormat("nb-NO", { weekday: "long" });
const scoreFormat = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 });
const userColor = "bg-blue-600 dark:bg-sky-400";
const communityColor = "bg-amber-700 dark:bg-amber-400";

function getSavedScore(date: Date) {
  const dateKeys = [
    formatDateToYYYYMMDD(date),
    date.toLocaleDateString(),
    ...tryDateFormats(date),
  ];
  for (const dateKey of dateKeys) {
    try {
      const value = localStorage.getItem(`${dateKey}-correct`);
      if (value === null) continue;

      const result: unknown = JSON.parse(value);
      if (
        Array.isArray(result) &&
        result.length > 0 &&
        result.length <= QUESTIONS_PER_QUIZ &&
        result.every((answer) => typeof answer === "boolean")
      ) {
        return result.filter(Boolean).length;
      }
    } catch {
      // Try any other date formats used for saved results.
    }
  }
  return null;
}

function average(scores: Array<number | null>) {
  const submitted = scores.filter((score): score is number => score !== null);
  return submitted.length
    ? submitted.reduce((sum, score) => sum + score, 0) / submitted.length
    : null;
}

function formatScore(score: number | null) {
  return score === null ? "—" : scoreFormat.format(score);
}

function ScoreBar({ score, color }: { score: number | null; color: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_2.25rem] items-center gap-2">
      <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden="true">
        <div
          className={`h-full rounded-full ${color}`}
          style={{ width: `${((score ?? 0) / QUESTIONS_PER_QUIZ) * 100}%` }}
        />
      </div>
      <span className="text-right text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">
        {score === null ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">Ingen resultater</span>
          </>
        ) : (
          formatScore(score)
        )}
      </span>
    </div>
  );
}

export default function WeeklySummary({
  apiUrl,
  currentResult,
}: WeeklySummaryProps) {
  const [summary, setSummary] = useState<SummaryState>({ status: "loading" });
  const [shareStatus, setShareStatus] = useState<"copied" | "manual" | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function loadSummary() {
      setSummary({ status: "loading" });
      try {
        const response = await fetch(apiUrl, { signal: controller.signal });
        if (!response.ok) throw new Error(`Status ${response.status}`);
        const data: WeeklySummaryResponse = await response.json();
        const communityAverage =
          data.weeklyAverageCorrect ??
          (data.totalSubmissions > 0
            ? data.weeklyAverage * QUESTIONS_PER_QUIZ
            : null);
        const period = dateFormat.formatRange(
          new Date(`${data.startDate}T12:00:00`),
          new Date(`${data.endDate}T12:00:00`)
        );
        const days = Object.entries(data.dailyAverageStats)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([dateKey, score]) => {
            const date = new Date(`${dateKey}T12:00:00`);
            const submissions =
              data.dailySubmissionCounts?.[dateKey] ?? data.totalSubmissions;
            return {
              date,
              theme: data.dailyThemes?.[dateKey],
              user: getSavedScore(date),
              community: submissions === 0 ? null : score,
            };
          });
        if (!controller.signal.aborted) {
          setSummary({ status: "ready", period, days, communityAverage });
        }
      } catch {
        if (!controller.signal.aborted) setSummary({ status: "error" });
      }
    }

    loadSummary();
    return () => controller.abort();
  }, [apiUrl]);

  const days =
    summary.status === "ready"
      ? summary.days.map((day) =>
          currentResult && formatDateToYYYYMMDD(day.date) === currentResult.dateKey
            ? { ...day, user: currentResult.score }
            : day
        )
      : [];
  const userAverage = average(days.map((day) => day.user));
  const communityAverage =
    summary.status === "ready" ? summary.communityAverage : null;
  let streak = 0;
  for (const day of [...days].reverse()) {
    if (day.user === null) break;
    streak += 1;
  }

  const shareText =
    summary.status === "ready"
      ? [
          `Fem kjappe · ${summary.period}`,
          ...days.map(({ date, user }) => {
            const label = weekdayFormat.format(date).slice(0, 3);
            if (user === null) return `${label} ${"⬜".repeat(QUESTIONS_PER_QUIZ)}`;
            const boxes = "🟩".repeat(user) + "🟥".repeat(QUESTIONS_PER_QUIZ - user);
            return `${label} ${boxes} ${user}/${QUESTIONS_PER_QUIZ}`;
          }),
          `Ditt snitt ${formatScore(userAverage)}/${QUESTIONS_PER_QUIZ}`,
          "https://www.femkjappe.no/",
        ].join("\n")
      : "";

  async function shareWeek() {
    try {
      await navigator.clipboard.writeText(shareText);
      setShareStatus("copied");
    } catch {
      setShareStatus("manual");
    }
  }

  return (
    <section
      aria-labelledby="weekly-summary-title"
      aria-busy={summary.status === "loading"}
      className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <header className="border-b border-slate-200 bg-gradient-to-br from-slate-50 to-blue-50/80 px-4 py-4 dark:border-slate-700 dark:from-slate-900 dark:to-slate-800 sm:px-5">
        <h2 id="weekly-summary-title" className="text-xl font-bold tracking-tight">
          Ukas oppsummering
        </h2>
        {summary.status === "ready" && (
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            {summary.period}
          </p>
        )}
      </header>

      {summary.status !== "ready" ? (
        <p role="status" className="px-4 py-4 text-sm text-slate-600 dark:text-slate-300 sm:px-5">
          {summary.status === "loading"
            ? "Laster ukas resultater …"
            : "Ukas resultater kunne ikke lastes."}
        </p>
      ) : (
        <div className="px-4 pb-4 pt-4 sm:px-5 sm:pb-5">
          <dl className="grid grid-cols-3 divide-x divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 py-3 text-center dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-800/70">
            <div className="px-1">
              <dt className="text-xs font-medium text-slate-600 dark:text-slate-300">Ditt snitt</dt>
              <dd className="mt-1 whitespace-nowrap text-xl font-bold tabular-nums tracking-tight">
                {formatScore(userAverage)}{" "}
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">/ 5</span>
              </dd>
            </div>
            <div className="px-1">
              <dt className="text-xs font-medium text-slate-600 dark:text-slate-300">Alles snitt</dt>
              <dd className="mt-1 whitespace-nowrap text-xl font-bold tabular-nums tracking-tight">
                {formatScore(communityAverage)}{" "}
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">/ 5</span>
              </dd>
            </div>
            <div className="px-1">
              <dt className="text-xs font-medium text-slate-600 dark:text-slate-300">På rad</dt>
              <dd className="mt-1 text-xl font-bold tabular-nums tracking-tight">
                {streak}{" "}
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {streak === 1 ? "dag" : "dager"}
                </span>
              </dd>
            </div>
          </dl>

          <div className="mb-3 mt-5 flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">Dag for dag</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">Riktige av 5</p>
          </div>
          <div
            className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300"
            aria-hidden="true"
          >
            <span className="inline-flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${userColor}`} />
              Du
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${communityColor}`} />
              Alle
            </span>
          </div>
          <ul aria-label="Resultater dag for dag" className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
            {days.map((day) => {
              const weekday = weekdayFormat.format(day.date);
              return (
                <li
                  key={day.date.toISOString()}
                  className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-3 py-2.5"
                >
                  <div className="min-w-0">
                    <span className="block text-xs font-medium capitalize text-slate-600 dark:text-slate-300">
                      <span className="sr-only">{weekday}</span>
                      <span aria-hidden="true">{weekday.slice(0, 3)}</span>
                    </span>
                    {day.theme && (
                      <span className="mt-0.5 block break-words text-xs font-semibold leading-4">
                        {day.theme}
                      </span>
                    )}
                  </div>
                  <dl className="grid min-w-0 gap-1.5">
                    <dt className="sr-only">Dine riktige svar av 5</dt>
                    <dd>
                      <ScoreBar score={day.user} color={userColor} />
                    </dd>
                    <dt className="sr-only">Gjennomsnitt for alle, av 5</dt>
                    <dd>
                      <ScoreBar score={day.community} color={communityColor} />
                    </dd>
                  </dl>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-700">
            <button
              type="button"
              onClick={shareWeek}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800"
            >
              Kopier ukas resultat
            </button>
            {shareStatus === "copied" && (
              <p role="status" className="mt-2 text-xs">Ukas resultat er kopiert.</p>
            )}
            {shareStatus === "manual" && (
              <label className="mt-2 block text-xs">
                Marker og kopier ukas resultat.
                <textarea
                  readOnly
                  value={shareText}
                  rows={7}
                  onFocus={(event) => event.target.select()}
                  className="mt-1 w-full rounded border border-slate-300 p-2 dark:border-slate-600 dark:bg-slate-800"
                />
              </label>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
