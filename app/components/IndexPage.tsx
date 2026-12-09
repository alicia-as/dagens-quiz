"use client";
import React, { useEffect, useRef, useState } from "react";

import ScoreBoxes from "../ScoreBoxes";
import levenshtein from "js-levenshtein";
import { useRouter, useSearchParams } from "next/navigation";
import ClipboardModal from "../ClipboardModal";
import Image from "next/image";
import WeeklySummary from "./WeeklySummary";
import { isFriday } from "../utils";

const LEVENSHTEIN_THRESHOLD = 2; // Adjust this value as needed

function formatDate(date: string) {
  return `${date.slice(6, 8)}/${date.slice(4, 6)}/${date.slice(0, 4)}`;
}

interface Data {
  questions: Question[];
  theme?: string;
  announcement?: string; // Optional, but useful for handling typos, etc.
}
interface Question {
  question: string;
  answer: string; // Ideally, this shouldn't be on the client side
  aliases?: string[]; // Optional, but useful for handling typos, etc.
  image?: {
    src: string;
    alt: string;
    width: number;
    height: number;
  };
}

interface IndexPageProps {
  quizDate?: string;
}

const IndexPage: React.FC<IndexPageProps> = ({ quizDate }) => {
  const [isLoading, setIsLoading] = useState(true);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [theme, setTheme] = useState<string | undefined>();
  const [announcement, setAnnouncement] = useState<string | undefined>();
  const [userAnswers, setUserAnswers] = useState<string[]>([]);
  const [selfCorrected, setSelfCorrected] = useState<boolean[]>([]);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submissionInProgress = useRef(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [averageCorrect, setAverageCorrect] = useState<number | null>(null);
  const [totalSubmissions, setTotalSubmissions] = useState<number | null>(null);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [prevDate, setPrevDate] = useState<string | null>(null);
  const [nextDate, setNextDate] = useState<string | null>(null);

  const router = useRouter();
  const searchParams = useSearchParams();
  const dateKey = (quizDate ?? new Date().toISOString().slice(0, 10)).replace(
    /-/g,
    ""
  );

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setQuestions([]);
    setTheme(undefined);
    setAnnouncement(undefined);

    const fetchQuestions = async () => {
      try {
        const response = await fetch(`/api/questions?date=${dateKey}`, {
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = await response.json();
        if (controller.signal.aborted) return;
        setQuestions(data.questions || data);
        setTheme(data.theme);
        setAnnouncement(data.announcement);
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("Failed to fetch questions", error);
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    };

    fetchQuestions();
    return () => controller.abort();
  }, [dateKey]);

  useEffect(() => {
    // Fetch the list of available dates
    const fetchDates = async () => {
      const response = await fetch("/api/available-dates");
      const dates = await response.json();

      // Find previous and next dates
      const currentIndex = dates.indexOf(dateKey);
      if (currentIndex !== -1) {
        setPrevDate(currentIndex > 0 ? dates[currentIndex - 1] : null);
        setNextDate(
          currentIndex < dates.length - 1 ? dates[currentIndex + 1] : null
        );
      } else {
        setPrevDate(dates[dates.length - 1]);
        setNextDate(null);
      }
    };

    fetchDates();
  }, [dateKey]);

  useEffect(() => {
    const legacyDateKey = quizDate
      ? formatDate(dateKey)
      : new Date().toLocaleDateString();
    const answers =
      localStorage.getItem(`${dateKey}-answers`) ??
      localStorage.getItem(`${legacyDateKey}-answers`);
    setUserAnswers(answers ? JSON.parse(answers) : []);
    try {
      const saved: unknown = JSON.parse(
        localStorage.getItem(`${dateKey}-overturns`) ?? "[]"
      );
      setSelfCorrected(
        answers && Array.isArray(saved) ? saved.map((value) => value === true) : []
      );
    } catch {
      setSelfCorrected([]);
    }
    setIsSubmitted(answers !== null);
    setWarningMessage(null);
  }, [dateKey, quizDate]);

  useEffect(() => {
    if (quizDate || !isSubmitted || isSubmitting) return;

    const fetchSummary = async () => {
      try {
        const response = await fetch("/api/summary");
        if (!response.ok) return;
        const data = await response.json();
        setAverageCorrect(data.averageCorrect);
        setTotalSubmissions(data.totalSubmissions);
      } catch (error) {
        console.error("Couldn't fetch summary", error);
      }
    };

    fetchSummary();
  }, [dateKey, isSubmitted, isSubmitting, quizDate]);

  const handleSubmit = async () => {
    if (isSubmitted || submissionInProgress.current) return;
    if (
      userAnswers.length !== questions.length ||
      userAnswers.some(
        (answer) => !answer || answer.trim() === "" || answer === null
      )
    ) {
      setWarningMessage("Vennligst fyll ut alle svarene før du sender inn.");
      return;
    }

    const correctArray = questions.map((_, index) => isCorrect(index));
    localStorage.setItem(`${dateKey}-answers`, JSON.stringify(userAnswers));
    localStorage.setItem(`${dateKey}-correct`, JSON.stringify(correctArray));

    const submissionDate = new Date().toISOString().slice(0, 10);
    const isCurrentQuiz = dateKey === submissionDate.replace(/-/g, "");
    setIsSubmitting(isCurrentQuiz);
    setIsSubmitted(true);
    if (!isCurrentQuiz) return;

    submissionInProgress.current = true;
    try {
      const response = await fetch("/api/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          answers: userAnswers,
          numberOfCorrect: correctArray.filter(Boolean).length,
          quizDate: submissionDate,
        }),
      });

      const result = await response.json();
      if (response.ok) {
        console.log("Submission successful", result);
      } else {
        console.error("Submission failed", result);
      }
    } catch (error) {
      console.error("Error submitting answers", error);
    } finally {
      submissionInProgress.current = false;
      setIsSubmitting(false);
    }
  };

  const isAliasCorrect = (index: number) => {
    const userAnswer = userAnswers[index]?.toLowerCase().trim();
    return questions[index].aliases?.some(
      (alias) =>
        levenshtein(userAnswer, alias.toLowerCase()) <= LEVENSHTEIN_THRESHOLD
    );
  };

  const isCorrect = (index: number) => {
    const userAnswer = userAnswers[index]?.toLowerCase().trim();
    if (!userAnswer) return false;
    const correctAnswer = questions[index]?.answer.toLowerCase();
    const isAlias = isAliasCorrect(index);

    return (
      userAnswer === correctAnswer ||
      isAlias ||
      levenshtein(userAnswer, correctAnswer) <= LEVENSHTEIN_THRESHOLD
    );
  };

  const personalCorrect = (corrections: boolean[]) =>
    questions.map((_, index) => isCorrect(index) || Boolean(corrections[index]));

  const toggleSelfCorrection = (index: number) => {
    const corrections = questions.map((_, position) =>
      position === index ? !selfCorrected[position] : Boolean(selfCorrected[position])
    );
    localStorage.setItem(`${dateKey}-overturns`, JSON.stringify(corrections));
    localStorage.setItem(`${dateKey}-correct`, JSON.stringify(personalCorrect(corrections)));
    setSelfCorrected(corrections);
  };

  const handleShare = () => {
    // Determine the date to include in the URL
    const today = new Date().toISOString().split("T")[0];
    const dateFromURL = searchParams?.get("date");

    const quizDateToUse = quizDate || dateFromURL || today; // Use quizDate prop, then URL param, else today

    // Generate result string
    const results = questions.map((_, index) => {
      if (isCorrect(index)) return "🟩";
      return selfCorrected[index] ? "🟨" : "🟥";
    });
    const correctionNote = results.includes("🟨") ? "\n🟨 = rettet selv" : "";

    // Construct URL with date
    const shareableURL = `https://www.femkjappe.no${
      quizDateToUse !== today ? `?date=${quizDateToUse}` : ""
    }`;

    // Copy result string and link to clipboard
    navigator.clipboard
      .writeText(
        `${results.join("")}${correctionNote}\nSpill fem kjappe på: ${shareableURL}${
          theme ? ` Dagens tema: ${theme}` : ""
        }`
      )
      .then(
        () => setIsModalOpen(true),
        (err) => console.error("Could not copy text: ", err)
      );
  };

  const handleAnswerChange = (index: number, answer: string) => {
    const newAnswers = [...userAnswers];
    newAnswers[index] = answer;
    setUserAnswers(newAnswers);
    if (warningMessage) {
      setWarningMessage(null);
    }
  };

  return (
    <div className="max-w-md mx-auto mt-4 rounded-lg p-4 bg-slate-400 dark:bg-gray-600 text-gray-800 dark:text-gray-300">
      <ClipboardModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
      >
        <p>Resultatene er kopiert til din utklippstavle!</p>
      </ClipboardModal>
      <div className="flex items-center justify-center mb-4">
        <Image src="/logo.svg" alt="Fem Kjappe logo" width={40} height={100} />
        {/* ITalic */}
        <h1 className="text-3xl font-bold text-center m2-4  text-primary italic">
          kjappe{quizDate ? ` - ${formatDate(dateKey)}` : ""}
        </h1>
      </div>
      {theme && (
        <p className="text-center text-gray-700 dark:text-gray-200 text-sm my-2">
          <span className="font-semibold">Tema:</span> {theme}
        </p>
      )}
      {announcement && (
        <div className="my-4 px-4 py-2 text-center text-sm text-gray-800 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 rounded flex items-center justify-center gap-2 border-2 border-dashed border-gray-400 dark:border-gray-500">
          {announcement}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
      >
        {" "}
        {isLoading && <p>Laster spørsmål...</p>}
        {!isLoading && questions.length === 0 && (
          // Nice message to show when there are no questions
          <div className="my-4 text-center">
            <p>Ingen spørsmål i dag!</p>
            <p>Sjekk tilbake i morgen 😎</p>
          </div>
        )}
        {warningMessage && (
          <p className="text-red-500 text-center mt-2">{warningMessage}</p>
        )}
        {questions.map((question, index) => (
          <div key={index} className="mb-4">
            <p className="font-semibold mb-2">{question.question}</p>
            {question.image && (
              <Image
                src={question.image.src}
                alt={question.image.alt}
                width={question.image.width}
                height={question.image.height}
                sizes="(max-width: 240px) calc(100vw - 32px), 208px"
                className="mx-auto mb-2 h-auto max-h-24 w-auto max-w-[min(100%,13rem)] object-contain"
              />
            )}
            {isSubmitted ? (
              <div>
                <p className="font-medium">
                  Ditt svar:{" "}
                  <span className="font-normal text-gray-200">
                    {userAnswers[index]}
                  </span>
                </p>
                <p
                  className={
                    isCorrect(index) || selfCorrected[index]
                      ? "text-green-200"
                      : "text-red-200"
                  }
                >
                  {isCorrect(index)
                    ? isAliasCorrect(index)
                      ? `✅ Korrekt.\n${question.answer}`
                      : "✅ Korrekt!"
                    : selfCorrected[index]
                      ? `✓ Rettet av deg. Fasit: '${question.answer}'`
                      : `❌ Feil. Rett svar: '${question.answer}'`}
                </p>
                {!isCorrect(index) && (
                  <button
                    type="button"
                    onClick={() => toggleSelfCorrection(index)}
                    aria-pressed={Boolean(selfCorrected[index])}
                    className="mt-1 min-h-8 rounded px-1 text-sm font-medium underline"
                  >
                    {selfCorrected[index] ? "Angre egen retting" : "Godkjenn selv"}
                  </button>
                )}
              </div>
            ) : (
              <input
                type="text"
                value={userAnswers[index]}
                onChange={(e) => handleAnswerChange(index, e.target.value)}
                className="w-full p-2 border-2 text-gray-800 border-gray-300 rounded"
              />
            )}
          </div>
        ))}
        {!isSubmitted && questions.length > 0 && (
          <button
            type="submit"
            className="w-full bg-primary text-gray-300 p-2 rounded-lg hover:bg-opacity-80 "
          >
            Sjekk svarene
          </button>
        )}
      </form>
      {isSubmitted && <div className="mt-4">{/* Display results here */}</div>}
      {!quizDate && isSubmitted && averageCorrect !== null && (
        <div>
          <p>
            Dagens gjennomsnittlige riktige svar:{" "}
            {(averageCorrect * 5).toFixed(2)} / 5 ({totalSubmissions} svar)
          </p>
          <ScoreBoxes average={averageCorrect} />
        </div>
      )}

      {isSubmitted && !isSubmitting && isFriday(new Date()) && (
        <WeeklySummary
          apiUrl="/api/weeklySummary"
          currentResult={
            questions.length > 0
              ? { dateKey, score: personalCorrect(selfCorrected).filter(Boolean).length }
              : undefined
          }
        />
      )}
      {isSubmitted && (
        <button
          onClick={handleShare}
          className="w-full bg-green-400 dark:bg-green-600 font-medium text-white dark:text-gray-300 p-2 rounded-lg hover:bg-opacity-80 mt-4"
        >
          Del ditt resultat!
        </button>
      )}

      <div className="flex justify-between mt-4 text-xl">
        {prevDate && (
          <button
            onClick={() => router.push(`/${prevDate}`)}
            className=" p-2 rounded hover:text-primary"
          >
            ←<span className="text-sm"> Forrige</span>
          </button>
        )}
        {nextDate && (
          <button
            onClick={() => router.push(`/${nextDate}`)}
            className=" p-2 rounded hover:text-primary"
          >
            <span className="text-sm">Neste </span>→
          </button>
        )}
      </div>
    </div>
  );
};

export default IndexPage;
