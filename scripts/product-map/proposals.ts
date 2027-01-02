/**
 * Ideas for specializations that hold more than one product. None of this is approved or built: it is only drawn as a layer of its
 * own on the product map (scripts/product-map.ts). Products are written by name, and the script stops when a name does not exist.
 */
export interface GroupProposal { name: string; members: string[]; reason: string }
export interface SplitProposal { product: string; variants: { name: string; note?: string }[]; reason: string }

/** A. Products that exist already, put into one specialization. None are open: the groups are built (src/data/shells.ts). */
export const GROUPS: GroupProposal[] = [];

/** B. Products that bundle two things today, split into variants. Each variant would be a new product with a recipe of its own. */
export const SPLITS: SplitProposal[] = [
  { product: 'Cut Meat & Dairy Products', variants: [{ name: 'Cut Meat', note: 'from livestock' }, { name: 'Dairy Products', note: 'from milk' }], reason: 'Makes the ranch and the dairy farm matter separately.' },
  { product: 'Roasted Coffee & Syrups', variants: [{ name: 'Roasted Coffee' }, { name: 'Syrups' }], reason: 'Coffee against sugar as the main input.' },
  { product: 'Bottled & Craft Beverages', variants: [{ name: 'Bottled Drinks', note: 'cheap, high volume' }, { name: 'Craft Beverages', note: 'quality pays' }], reason: 'Cheap volume against paid quality.' },
  { product: 'Structural & Sheet Steel', variants: [{ name: 'Structural Steel', note: 'construction demand' }, { name: 'Sheet Steel', note: 'cars and appliances' }], reason: 'Construction demand against cars and appliances.' },
  { product: 'Supermarket & Grocery', variants: [{ name: 'Discount Grocer' }, { name: 'Premium Grocer' }], reason: 'Same goods, different quality and shoppers.' },
  { product: 'Grains & Corn', variants: [{ name: 'Wheat' }, { name: 'Corn' }], reason: 'Different climates.' },
];
