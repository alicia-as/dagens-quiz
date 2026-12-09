// pages/api/weeklySummary.ts
import { NextApiRequest, NextApiResponse } from "next";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { isQuizScore, QUESTIONS_PER_QUIZ } from "../../app/utils";
import { app } from "../api/firebaseConfig";
import {
  getFirestore,
  collection,
  query,
  where,
  getDocs,
} from "firebase/firestore";

const db = getFirestore(app);

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== "GET") {
    return res.status(405).end("Method Not Allowed");
  }

  try {
    const { startDate, endDate, weekDays } = getCurrentWeekRange();
    const submissionsRef = collection(db, "submissions");

    let totalCorrect = 0;
    let totalSubmissions = 0;

    const dailyAverageStats: Record<string, number> = {};
    const dailySubmissionCounts: Record<string, number> = {};
    const dailyThemes: Record<string, string> = {};

    for (const day of weekDays) {
      const q = query(submissionsRef, where("submissionDate", "==", day));
      const [querySnapshot, theme] = await Promise.all([
        getDocs(q),
        readTheme(day),
      ]);

      let dayCorrect = 0;
      let daySubmissions = 0;

      querySnapshot.forEach((doc) => {
        const score = doc.data().numberOfCorrect;
        if (!isQuizScore(score)) return;
        dayCorrect += score;
        daySubmissions++;
      });

      dailyAverageStats[day] =
        daySubmissions > 0 ? dayCorrect / daySubmissions : 0;
      dailySubmissionCounts[day] = daySubmissions;
      if (theme) dailyThemes[day] = theme;

      totalCorrect += dayCorrect;
      totalSubmissions += daySubmissions;
    }

    const weeklyAverageCorrect =
      totalSubmissions > 0 ? totalCorrect / totalSubmissions : null;
    const weeklyAverage = (weeklyAverageCorrect ?? 0) / QUESTIONS_PER_QUIZ;

    res.status(200).json({
      weeklyAverage: Number(weeklyAverage.toFixed(2)),
      weeklyAverageCorrect,
      totalSubmissions,
      dailyAverageStats,
      dailySubmissionCounts,
      dailyThemes,
      startDate,
      endDate,
    });
  } catch (error) {
    console.error("Error fetching weekly summary: ", error);
    res.status(500).json({ error: "Failed to fetch weekly summary" });
  }
}

async function readTheme(date: string) {
  const filename = `${date.replace(/-/g, "")}.json`;
  const filePath = path.join(process.cwd(), "questions", filename);

  try {
    const quiz: unknown = JSON.parse(await readFile(filePath, "utf8"));
    if (
      quiz &&
      typeof quiz === "object" &&
      "theme" in quiz &&
      typeof quiz.theme === "string"
    ) {
      return quiz.theme;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(`Could not read the theme for ${date}:`, error);
    }
  }
}

function getCurrentWeekRange() {
  const today = new Date();
  const day = today.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;

  const startDate = new Date(today);
  startDate.setUTCDate(today.getUTCDate() + diffToMonday);
  const endDate = new Date(startDate);
  endDate.setUTCDate(startDate.getUTCDate() + 4);

  const weekDays = Array.from({ length: 5 }, (_, i) => {
    const date = new Date(startDate);
    date.setUTCDate(startDate.getUTCDate() + i);
    return formatDate(date);
  });

  return {
    startDate: formatDate(startDate),
    endDate: formatDate(endDate),
    weekDays,
  };
}

function formatDate(date: Date): string {
  return date.toISOString().split("T")[0];
}
