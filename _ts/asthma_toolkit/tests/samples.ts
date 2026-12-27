import type { Preset } from "../schema";

/** Plans for testing the logic. Separate from the presets in regimens.toml, so those can change freely. */
export const samples: Preset[] = [
	{
		id: "symbicort-prn",
		age: "12plus",
		label: "Symbicort 200 PRN",
		detail: "1-2 puffs BID PRN",
		items: [{ product: "symbicort_200", puffs: [1, 2], freq: "BID PRN" }],
	},
	{
		id: "symbicort-smart-1",
		age: "12plus",
		label: "Symbicort 200 SMART",
		detail: "1 puff BID + 1-2 puffs PRN",
		items: [
			{ product: "symbicort_200", puffs: [1, 1], freq: "BID" },
			{ product: "symbicort_200", puffs: [1, 2], freq: "PRN" },
		],
	},
	{
		id: "symbicort-smart-2",
		age: "12plus",
		label: "Symbicort 200 SMART",
		detail: "2 puffs BID + 1-2 puffs PRN",
		items: [
			{ product: "symbicort_200", puffs: [2, 2], freq: "BID" },
			{ product: "symbicort_200", puffs: [1, 2], freq: "PRN" },
		],
	},
	{
		id: "atectura-160",
		age: "12plus",
		label: "Atectura 160/150",
		detail: "1 puff OD + Ventolin PRN",
		items: [
			{ product: "atectura_160", puffs: [1, 1], freq: "OD" },
			{ product: "ventolin", puffs: [1, 2], freq: "Q4H PRN" },
		],
	},
	{
		id: "atectura-320",
		age: "12plus",
		label: "Atectura 320/150",
		detail: "1 puff OD + Ventolin PRN",
		items: [
			{ product: "atectura_320", puffs: [1, 1], freq: "OD" },
			{ product: "ventolin", puffs: [1, 2], freq: "Q4H PRN" },
		],
	},
	{
		id: "enerzair",
		age: "12plus",
		label: "Enerzair 160/50/150",
		detail: "1 puff OD + Ventolin PRN",
		items: [
			{ product: "enerzair", puffs: [1, 1], freq: "OD" },
			{ product: "ventolin", puffs: [1, 2], freq: "Q4H PRN" },
		],
	},
	{
		id: "trelegy-200",
		age: "12plus",
		label: "Trelegy 200/62.5/25",
		detail: "1 puff OD + Ventolin PRN",
		items: [
			{ product: "trelegy_200", puffs: [1, 1], freq: "OD" },
			{ product: "ventolin", puffs: [1, 2], freq: "Q4H PRN" },
		],
	},
	{
		id: "ventolin-ics-12plus",
		age: "12plus",
		label: "Ventolin + Alvesco PRN",
		detail: "taken together, no maintenance",
		items: [
			{ product: "ventolin", puffs: [1, 2], freq: "Q4H PRN" },
			{ product: "alvesco_200", puffs: [1, 1], freq: "WITH RELIEVER" },
		],
	},
	{
		id: "alvesco-6to11",
		age: "6to11",
		label: "Alvesco 200",
		detail: "1 puff OD + Ventolin PRN",
		items: [
			{ product: "alvesco_200", puffs: [1, 1], freq: "OD" },
			{ product: "ventolin", puffs: [1, 2], freq: "Q4H PRN" },
		],
	},
	{
		id: "flovent-6to11",
		age: "6to11",
		label: "Flovent 50",
		detail: "4 puffs BID + Ventolin PRN",
		items: [
			{ product: "flovent_50", puffs: [4, 4], freq: "BID" },
			{ product: "ventolin", puffs: [1, 2], freq: "Q4H PRN" },
		],
	},
	{
		id: "ventolin-ics-6to11",
		age: "6to11",
		label: "Ventolin + Alvesco PRN",
		detail: "taken together, no maintenance",
		items: [
			{ product: "ventolin", puffs: [1, 2], freq: "Q4H PRN" },
			{ product: "alvesco_200", puffs: [1, 1], freq: "WITH RELIEVER" },
		],
	},
	{
		id: "flovent-low-under6",
		age: "under6",
		label: "Flovent 50",
		detail: "1 puff BID + Ventolin PRN",
		items: [
			{ product: "flovent_50", puffs: [1, 1], freq: "BID" },
			{ product: "ventolin", puffs: [2, 4], freq: "Q4H PRN" },
		],
	},
	{
		id: "flovent-medium-under6",
		age: "under6",
		label: "Flovent 50",
		detail: "2 puffs BID + Ventolin PRN",
		items: [
			{ product: "flovent_50", puffs: [2, 2], freq: "BID" },
			{ product: "ventolin", puffs: [2, 4], freq: "Q4H PRN" },
		],
	},
];
