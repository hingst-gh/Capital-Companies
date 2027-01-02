/**
 * What the browser needs to know about the game itself, apart from any one week: names, units, recipes and the numbers that stand in sentences on the
 * screens. Everything is named here one by one, and only what the screens show is. How the game is balanced stays on the server: input scales,
 * target returns, how rivals price, how buyers react to a price, and how fast machines wear and people learn.
 */
import { tunedRecipes } from '../data/balance.ts';
import { K } from '../data/constants.ts';
import { FEATURE_IDS, FEATURE_RULES, FEATURES, costShareOf } from '../data/features.ts';
import { F, GRADE_NAMES, SHARE } from '../data/finance.ts';
import { isConsumerProduct } from '../data/households.ts';
import { DISTRICT_IDS, groupOf, homeDistrict, LAND, landUnits, suitedDistricts } from '../data/land.ts';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { isStore, merchOf, storesFor } from '../data/retail.ts';
import { TRANSPORT } from '../data/transport.ts';
import type { LaneMode, TerminalKind } from '../data/transport.ts';
import * as E from '../engine/index.ts';
import type { World } from '../engine/index.ts';
import { ASK_OFFSET, LEAST_MARKUP, MAX_ORDER_CENTS, MAX_UNIT_CENTS, STOCK_TARGET, TOP_QUALITY } from '../engine/validate.ts';
import { pick, shown } from './views/plain.ts';
import { plainWords } from './words.ts';

const named = <I extends string>(names: Record<I, string>) => (Object.keys(names) as I[]).map((id) => ({ id, name: names[id] }));

function productOf(id: ProductId) {
  const def = RECIPES[id], t = tunedRecipes()[id], ag = def.agriculture, store = isStore(id);
  return {
    ...pick(def, 'id', 'name', 'unitLabel', 'storable'), industry: def.domain,
    /** False for what has no quality to compare or set a limit on, like power. */
    graded: def.qualityModel !== 'QUALITYLESS_CAPACITY',
    /** Households buy it, and the stores that sell it to them. */
    consumer: isConsumerProduct(id), soldIn: storesFor(id),
    /** A lab can work on it. */
    researchable: E.canResearch(id),
    /** The building that makes it. A store makes nothing: what it sells is in `sells`. */
    building: {
      name: plainWords(def.facilityName), store, /** It researches a product of its company's choice, and makes nothing to sell. */ lab: isLab(id), sells: store ? merchOf(id) : [], landUse: groupOf(id), homeDistrict: homeDistrict(id), districts: suitedDistricts(id), land: landUnits(id, 1),
      /** At level 1 with a normal crew: output a week in milli-units, work hours for one unit, and Employees. `labor` is the index of their tier. */
      output: t.capacityMilli, hoursPerUnit: shown(E.hoursPerUnit(id), 1), crew: t.fteTenths / 10, labor: t.wageTier - 1,
      machine: E.usesMachines(id) ? { product: def.maintenanceOemId, normal: E.normalMachines(id, 1) } : null, features: FEATURE_IDS.filter((f) => E.featureFits(id, f)),
      crop: ag ? { weeks: ag.growthCycleTicks, climates: [...ag.suitableClimates], winterYield: ag.seasonalYieldMultiplier[3] } : null, mine: E.isExtraction(id), renewable: E.isRenewable(id), survey: E.canSurvey(id),
    },
    /** For one unit of it. */
    inputs: t.inputs.map((i) => ({ product: i.productId, qty: shown(i.qty, 2), optional: i.optional, /** One that lifts the quality of what is made. */ premium: i.premium !== undefined })),
  };
}

/** The numbers in the sentences on the screens. Money is in cents, rates are parts of 1, and a year's unless the name says a week's. */
const rules = () => ({
  time: { weeksPerMonth: K.ticksPerMonth, weeksPerQuarter: K.ticksPerQuarter, weeksPerYear: K.ticksPerYear },
  tax: { corporate: K.corpTaxRate, property: K.propertyTaxRate, graceWeeks: K.taxGraceTicks, loanFee: K.taxLoanFee, loanSpread: K.taxLoanSpread },
  work: { hoursPerEmployee: K.hoursPerEmployeeWeek, staffMaxPct: K.staffMaxPct, stanceWage: pick(K.stanceWage, 'budget', 'standard', 'elite'), softwareTopUpMax: K.saasMaxTopUp, loadCap: K.cuCap },
  buildings: {
    buildWeeks: K.buildTicks, saleShare: K.divestRecovery, automationMaxLevel: K.automationMaxLevel, automationHoursCut: K.automationHoursCut, featureWeeks: FEATURE_RULES.buildTicks, featureSlotsMax: FEATURE_RULES.slotsMax,
    standardQuality: K.marketQuality, machineWarnQuality: K.machineWarnQ, tradeInFee: K.machineTradeInFee, searchWeeks: K.prospectTicks, autoSearchAt: K.autoProspectAt, depositTail: K.reserveTailShare, peakerExtra: K.peakerExtra, peakerFuel: K.peakerFuelMult,
  },
  selling: { stockWeeks: K.finishedStockWeeks, directMarkup: K.directMarkupDefault, directHandling: K.directHandlingShare, parcelFeePerM3: K.parcelFeePerM3Cents, parcelHoursPerM3: K.parcelHoursPerM3, marketingFadeAWeek: K.brandDecay },
  /**
   * What a setting may be, from the same numbers that check it: shares are parts of 1, money is in cents. Above `most` an order with `refused` is refused;
   * in the others the value is held to the limit, and the answer to the order says so (`held`). `start` is the value until the player sets one.
   * `step` is one press of + or - on the sandbox's controls; `stepShare` is that as a part of a price: the product's reference price
   * (`market.products[].reference`), or for a fixed shelf price the price itself.
   */
  settings: {
    inputWeeks: { least: 1, most: K.maxParWeeks, step: 1 }, stockWeeks: { least: 0, most: K.maxStockWeeks, start: K.finishedStockWeeks, step: 1 },
    /** A stock target, from `least` to so many weeks of all that the buildings could sell. What that comes to for each good is `most` in `me.stock.rows`. */ stockTarget: { ...STOCK_TARGET, refused: true },
    /** Our price against the going one, for the company and in one city. */ askOffset: { ...ASK_OFFSET, step: 0.01 }, shelfMarkup: { least: LEAST_MARKUP, most: K.maxShelfMarkup, step: 0.01 }, directMarkup: { least: LEAST_MARKUP, most: K.maxShelfMarkup, start: K.directMarkupDefault, step: 0.01 },
    /** Of a minimum quality. */ quality: { least: 0, most: TOP_QUALITY, step: 5 }, /** The quality under which machines are replaced. */ replaceBelow: { least: 0, most: TOP_QUALITY, start: K.machineReplaceBelow, step: 5 },
    /** One unit: our fixed price to companies. */ askPrice: { least: 1, most: MAX_UNIT_CENTS, refused: true, stepShare: 0.01 },
    /** One unit: a shelf price, the most we pay, or the price a reserve switches in at. */ unitPrice: { least: 1, most: MAX_UNIT_CENTS, refused: true, stepShare: 0.02 }, machinePrice: { least: 1, most: MAX_ORDER_CENTS, refused: true, stepShare: 0.02 },
    /** A royalty for one unit made with licensed research. The most is the product's own (`me.licences`). */ royalty: { least: 1, refused: true, stepShare: 0.005 }, /** The least that licensed research has to be. */ researchQuality: { least: 0, most: TOP_QUALITY, refused: true, step: 5 },
    /** A week. The step for soil grows with the size of a farm; this is the least. */ marketing: { least: 0, most: MAX_ORDER_CENTS, refused: true, step: 250_00 }, soilSpend: { least: 0, most: MAX_ORDER_CENTS, refused: true, step: 100_00 },
    /** Percent of the normal crew, and of the hours our computers carry. */ staff: { least: 0, most: K.staffMaxPct, step: 10 }, softwareSeats: { least: 0, most: K.saasMaxTopUp * 100, step: 10 },
    upkeep: { least: 0, most: 1, start: K.defaultUpkeep, step: 0.05 }, /** 0 is off. */ soilFloor: { least: 0, most: 1, step: 0.05 },
    /** The most is the building's own room (`facilities[].machines.room`). */ machinesWanted: { least: 0, refused: true, step: 1 },
    /** Null is the whole credit line. Below the least it is refused too. The step grows with the amount; this is the least. */ autoCredit: { least: 0, most: MAX_ORDER_CENTS, start: K.autoCreditStart, refused: true, step: 1000_00 },
  },
  land: {
    buy: LAND.allowBuy, rent: LAND.allowRent, useIt: LAND.useIt, idleWeeks: LAND.idleWeeks, idleTaxAWeek: LAND.holdingTax, idleRefund: LAND.idleRefund, listWeeks: LAND.listWeeks, saleFee: LAND.sellFee,
    rentYield: LAND.rentYield, rentRiseAWeek: LAND.rentRiseCap, ownShareSurcharge: LAND.ownShareSurcharge, cityUse: LAND.cityUse, bigFind: [...LAND.bigFind],
  },
  freight: {
    perM3Km: K.freightFeePerM3KmCents, capPer100Km: K.bulkFreightSharePer100Km, publicPremium: TRANSPORT.publicPremium - 1,
    lanes: (['sea', 'air'] as LaneMode[]).map((mode) => ({ mode, runningShare: TRANSPORT.lanes[mode].runningShare })),
    terminals: (['port', 'airport'] as TerminalKind[]).map((kind) => ({ kind, name: E.TERMINAL_NAME[kind], district: TRANSPORT.terminals[kind].district, /** Cents of handling a week that one level can do. */ levelRoom: TRANSPORT.terminals[kind].capacityCents })),
  },
  credit: { baseRate: K.baseRate, defaultOverdraftShare: F.defaultOverdraftShare, defaultWeeks: F.defaultWeeks, cureWeeks: F.cureWeeks, windUpWeeks: F.windUpWeeks, autoCreditStart: K.autoCreditStart, autoCreditWarn: K.autoCreditWarn },
  bonds: { lot: F.bondLot, min: F.bondMin, termWeeks: [...F.bondTerms], fee: F.bondFee },
  /** `unit` is how many of the numbers in views and orders make one share. */
  shares: { unit: SHARE, ownershipCap: F.aiOwnershipCap, buyPerWeek: F.buyPerTick, tenderMaxPremium: F.tenderMaxPremium },
  founder: { resetLoadShare: K.resetGateRatio },
});

/** The same for everybody in a world, and from one week to the next. */
export function catalogOf(w: World) {
  return {
    products: ALL_PRODUCT_IDS.map(productOf),
    industries: named(E.INDUSTRY_NAMES), districts: DISTRICT_IDS.map((id) => ({ id, name: E.DISTRICT_NAMES[id] })), climates: named(E.CLIMATE_NAMES), spans: named(E.SPAN_NAMES),
    laborTiers: ['General', 'Skilled', 'Degreed'], grades: [...GRADE_NAMES],
    features: FEATURE_IDS.map((id) => ({ id, ...pick(FEATURES[id], 'name', 'blurb'), addedToExpansion: FEATURES[id].costShare, /** For the buildings of these products it is another share, also where one can only stand from before the type came to hold one specialization. */ addedFor: Object.fromEntries(ALL_PRODUCT_IDS.filter((p) => costShareOf(id, p) !== FEATURES[id].costShare).map((p) => [p, costShareOf(id, p)])) })),
    cities: (w.cities ?? []).map((c) => ({ ...pick(c, 'id', 'name', 'kind', 'climate'), coastal: E.isCoastal(c) })),
    rules: rules(),
  };
}
export type Catalog = ReturnType<typeof catalogOf>;
