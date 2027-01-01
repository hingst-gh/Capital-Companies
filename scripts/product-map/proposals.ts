/**
 * Ideas for specializations that hold more than one product. None of this is approved or built: it is only drawn as a layer of its
 * own on the product map (scripts/product-map.ts). Products are written by name, and the script stops when a name does not exist.
 */
export interface GroupProposal { name: string; members: string[]; reason: string }
export interface SplitProposal { product: string; variants: { name: string; note?: string }[]; reason: string }

/** A. Products that exist already, put into one specialization, so that a building changes between them for free. */
export const GROUPS: GroupProposal[] = [
  { name: 'Vehicles', members: ['Economy Cars', 'Electric Vehicles (EVs)', 'City Buses', 'Commercial Trucks & Vans'], reason: 'Owner idea, 1 Jan: all cars could share a specialization. Trucks may be the exception, because they are also bought as machines.' },
  { name: 'Consumer devices', members: ['Smartphones', 'Personal Computers'], reason: 'One plant for devices that households buy. (Reason written for this map, not in the design note.)' },
  { name: 'Business hardware', members: ['Office Workstations & Gear', 'Commercial Servers'], reason: 'One plant for computers that companies buy. (Reason written for this map, not in the design note.)' },
  { name: 'Field crops', members: ['Grains & Corn', 'Oilseeds & Olives', 'Sugar Cane'], reason: 'Changed at harvest. Gives crop rotation a use.' },
  { name: 'Building shells', members: ['Residential Multifamily Shell', 'Commercial / Retail Shell', 'Industrial / Warehouse Shell'], reason: 'One construction site for all three shells. (Reason written for this map, not in the design note.)' },
  { name: 'Eating out', members: ['Coffee & Bakery Cafe', 'Fast-Casual Restaurant'], reason: 'Owner idea, 1 Jan: coffee shop, restaurant and bakery can be separate products, all in one specialization.' },
  { name: 'Clothing', members: ['Everyday Apparel', 'Luxury Fashion & Leather'], reason: 'Owner idea, 1 Jan: these seem to be the same.' },
  { name: 'Batteries and motors', members: ['Battery Cells', 'Electric Motors & Drives'], reason: 'Owner idea, 1 Jan: these could go together.' },
];

/** B. Products that bundle two things today, split into variants. Each variant would be a new product with a recipe of its own. */
export const SPLITS: SplitProposal[] = [
  { product: 'Cut Meat & Dairy Products', variants: [{ name: 'Cut Meat', note: 'from livestock' }, { name: 'Dairy Products', note: 'from milk' }], reason: 'Makes the ranch and the dairy farm matter separately.' },
  { product: 'Roasted Coffee & Syrups', variants: [{ name: 'Roasted Coffee' }, { name: 'Syrups' }], reason: 'Coffee against sugar as the main input.' },
  { product: 'Bottled & Craft Beverages', variants: [{ name: 'Bottled Drinks', note: 'cheap, high volume' }, { name: 'Craft Beverages', note: 'quality pays' }], reason: 'Cheap volume against paid quality.' },
  { product: 'Structural & Sheet Steel', variants: [{ name: 'Structural Steel', note: 'construction demand' }, { name: 'Sheet Steel', note: 'cars and appliances' }], reason: 'Construction demand against cars and appliances.' },
  { product: 'Supermarket & Grocery', variants: [{ name: 'Discount Grocer' }, { name: 'Premium Grocer' }], reason: 'Same goods, different quality and shoppers.' },
  { product: 'Grains & Corn', variants: [{ name: 'Wheat' }, { name: 'Corn' }], reason: 'Different climates.' },
];
