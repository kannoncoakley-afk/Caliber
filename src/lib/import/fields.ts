/**
 * What a column can hold, and the names files give it. Firearm lists bring forward bound book
 * lines (and inventory); stock lists add inventory. Names come from paper books, our own
 * downloads, and other dealer programs' exports.
 */

export type ImportKind = "firearms" | "stock";

export type FieldKey =
  // The firearm
  | "manufacturer" | "importer" | "model" | "serial" | "type" | "caliber"
  // When and where it came from
  | "received" | "from_name" | "from_business" | "from_first" | "from_middle" | "from_last"
  | "from_address" | "from_street" | "from_street2" | "from_city" | "from_state" | "from_zip"
  | "from_license" | "from_address_or_license" | "from_combined"
  // The old record
  | "ref" | "gone" | "status" | "book_note"
  // Inventory
  | "name" | "kind" | "brand" | "sku" | "upc" | "condition" | "location"
  | "cost" | "price" | "cost_cents" | "price_cents" | "quantity" | "reorder_point" | "item_notes" | "archived";

export interface FieldDef {
  key: FieldKey;
  label: string;
  group: string;
  /** Several columns can hold it (joined in order). */
  multi?: boolean;
  /** Column names that mean this, strongest first. */
  names: string[];
  hint?: string;
}

/** A column name boiled down for matching: "Serial #" and "serial_no" both become "serial number". */
export function normHeader(h: string): string {
  return h
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[#№]/g, " number ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map((w, i) => (i > 0 && /^(no|num|nbr|nmbr)$/.test(w) ? "number" : w))
    .join(" ");
}

const GUN = "The firearm";
const FROM = "Received from";
const OLD = "The old record";
const INV = "Inventory";

const RECEIVED_NAMES = [
  "date received", "received date", "date acquired", "acquired date", "acquisition date", "acquire date", "date of acquisition",
  "date of receipt", "receipt date", "receive date", "received on", "acquired on", "acquired", "received", "rec date", "recd date",
  "rcvd date", "date rcvd", "date recd", "acq date", "date in", "in date", "purchase date", "date purchased", "purchased",
  "date added", "added on", "date",
];

const FROM_FIELDS: FieldDef[] = [
  {
    key: "from_name", label: "Received from (name)", group: FROM,
    // "Name" first: on a bound book import a plain "Name" column is who it came from (unless it holds firearm names).
    names: [
      "name", "received from", "acquired from", "received from name", "acquired from name", "acquire name", "acquired from person",
      "purchased from", "bought from", "source name", "vendor name", "supplier name", "distributor name", "seller name",
      "from", "source", "vendor", "supplier", "seller", "distributor", "transferor", "consignor",
    ],
  },
  {
    key: "from_business", label: "Received from: business or licensee name", group: FROM,
    names: [
      "license name", "licensee name", "acquire license name", "acquire licensee name", "ffl name", "dealer name", "trade name",
      "business name", "company name", "organization name", "acquire organization name", "organization", "organisation",
      "company", "business", "licensee", "dealer",
    ],
  },
  { key: "from_first", label: "Received from: first name", group: FROM, names: ["first name", "acquire first name", "given name", "first", "fname"] },
  { key: "from_middle", label: "Received from: middle name", group: FROM, names: ["middle name", "acquire middle name", "middle initial", "middle", "mi"] },
  { key: "from_last", label: "Received from: last name", group: FROM, names: ["last name", "acquire last name", "surname", "family name", "last", "lname"] },
  {
    key: "from_address", label: "Received from: address", group: FROM,
    names: [
      "received from address", "acquired from address", "acquire address", "source address", "vendor address", "supplier address",
      "full address", "mailing address", "address",
    ],
  },
  { key: "from_street", label: "Received from: street", group: FROM, names: ["street address", "address 1", "address line 1", "acquire address 1", "addr 1", "street"] },
  { key: "from_street2", label: "Received from: address line 2", group: FROM, names: ["address 2", "address line 2", "acquire address 2", "addr 2", "suite", "apt", "unit"] },
  { key: "from_city", label: "Received from: city", group: FROM, names: ["city", "town", "acquire city"] },
  { key: "from_state", label: "Received from: state", group: FROM, names: ["state", "acquire state", "st", "province"] },
  { key: "from_zip", label: "Received from: ZIP code", group: FROM, names: ["zip", "zip code", "zipcode", "postal code", "acquire postal code", "postcode", "postal"] },
  {
    key: "from_license", label: "Received from: license number (FFL)", group: FROM,
    names: [
      "received from license number", "acquired from license number", "acquired from license", "acquire ffl number",
      "acquire license number", "ffl number", "ffl license number", "ffl license", "license number", "licensee number",
      "ffl", "license",
    ],
  },
  {
    key: "from_address_or_license", label: "Received from: address or license number", group: FROM,
    names: [
      "address or license number", "address or license", "address or ffl number", "address or ffl", "address license number",
      "address license", "address ffl", "address or license no",
    ],
    hint: "A license number goes in as the license; anything else as the address.",
  },
  {
    key: "from_combined", label: "Received from: name and address together", group: FROM,
    names: [
      "name and address or license number", "name and address or license", "name and license number", "name and address",
      "received from name and address", "acquired from name and address", "source name and address", "name address",
    ],
    hint: "Split into the name (the first line, or up to the first comma), the address (the rest), and any license number.",
  },
];

const BOOK_FIELDS: FieldDef[] = [
  {
    key: "manufacturer", label: "Manufacturer", group: GUN,
    names: [
      "manufacturer", "manufacturer and or importer", "manufacturer importer", "mfr importer", "manufacturer name", "firearm manufacturer",
      "mfr", "mfg", "mfgr", "manuf", "make", "maker", "brand",
    ],
  },
  { key: "importer", label: "Importer", group: GUN, names: ["importer", "importer name", "imported by", "import"] },
  { key: "model", label: "Model", group: GUN, names: ["model", "model name", "model number", "firearm model", "mdl"] },
  {
    key: "serial", label: "Serial number", group: GUN,
    names: ["serial number", "serial", "s n", "sn", "ser number", "ser", "serialnumber", "firearm serial number"],
  },
  { key: "type", label: "Type (pistol, rifle...)", group: GUN, names: ["type", "firearm type", "gun type", "weapon type", "type of firearm", "category", "class", "firearm class"] },
  {
    key: "caliber", label: "Caliber or gauge", group: GUN,
    names: ["caliber", "caliber or gauge", "caliber and gauge", "caliber gauge", "calibre", "cal", "gauge", "ga", "chambering", "chamber", "cartridge"],
  },
  { key: "received", label: "Date received", group: FROM, names: RECEIVED_NAMES },
  ...FROM_FIELDS,
  {
    key: "ref", label: "Where it is in the old record (page, line...)", group: OLD, multi: true,
    names: [
      "page", "page number", "book page", "line", "line number", "book line", "entry", "entry number", "log number", "log",
      "a and d number", "ad number", "book number", "bound book number", "record number", "record", "old line", "old line number",
      "volume", "book", "external id", "reference", "reference number", "ref", "ref number", "id", "number", "brought forward from",
    ],
    hint: "Written on each line with your answer to \"where are they recorded now\", so an inspector can find the firearm in the old record.",
  },
  {
    key: "gone", label: "Shows it's gone (a disposition)", group: OLD, multi: true,
    names: [
      "date of disposition", "disposition date", "disposed on", "date disposed", "disposed date", "dispose date", "disposal date",
      "date sold", "sold date", "sale date", "sold on", "date out", "out date", "date transferred", "transferred date", "transfer date",
      "disposition", "disposition type", "disposed to", "disposed to name", "disposition name", "dispose name", "sold to", "buyer",
      "transferee", "purchaser", "disposed to address", "disposed to license number", "transferee address", "form 4473 number",
      "4473 number", "form 4473", "4473", "disposition written at",
    ],
    hint: "A row with anything here has left the store, so it isn't brought forward.",
  },
  { key: "status", label: "Status (in stock, sold...)", group: OLD, names: ["status", "stock status", "item status", "firearm status", "in stock", "on hand", "sold", "available"] },
  { key: "book_note", label: "Note on the bound book line", group: OLD, names: ["note", "notes", "comment", "comments", "remarks", "memo"] },
];

/** Inventory details that ride along on a firearm list (or make up a stock list). */
const ITEM_FIELDS: FieldDef[] = [
  {
    key: "name", label: "Item name", group: INV,
    names: ["item name", "product name", "name", "item", "description", "item description", "product description", "product", "title", "desc", "display name"],
  },
  {
    key: "sku", label: "SKU or store code", group: INV,
    names: [
      "sku", "sku number", "item number", "item code", "product code", "part number", "stock number", "catalog number",
      "plu", "inventory number", "inv number", "code",
    ],
  },
  { key: "upc", label: "UPC (barcode)", group: INV, names: ["upc", "upc code", "barcode", "bar code", "upc ean", "ean upc", "ean", "gtin", "upc a"] },
  { key: "condition", label: "New or used", group: INV, names: ["condition", "new or used", "new used", "cond", "new used condition"] },
  {
    key: "location", label: "Location", group: INV,
    names: ["location", "bin location", "storage location", "bin", "shelf", "aisle", "loc", "store location", "shelf location"],
  },
  {
    key: "cost", label: "Cost each ($)", group: INV,
    names: [
      "cost", "unit cost", "cost each", "our cost", "dealer cost", "wholesale", "wholesale cost", "cost price", "avg cost",
      "average cost", "last cost", "purchase price", "buy price", "cost per unit", "landed cost",
    ],
  },
  { key: "cost_cents", label: "Cost each, in cents", group: INV, names: ["cost cents", "unit cost cents"] },
  {
    key: "price", label: "Price each ($)", group: INV,
    names: [
      "price", "retail", "retail price", "sell price", "selling price", "unit price", "list price", "price each", "our price",
      "current price", "sale price", "msrp",
    ],
  },
  { key: "price_cents", label: "Price each, in cents", group: INV, names: ["price cents", "retail cents"] },
  { key: "item_notes", label: "Inventory notes", group: INV, names: ["inventory notes", "item notes", "notes", "note", "comments", "comment", "remarks", "memo"] },
];

const STOCK_FIELDS: FieldDef[] = [
  ITEM_FIELDS[0],
  {
    key: "kind", label: "Kind (category)", group: INV,
    names: ["kind", "category", "department", "dept", "item type", "product type", "type", "class", "group", "product category", "item category"],
    hint: "Each category is matched to a kind of item below. Firearms are left out: they come in through a firearm list.",
  },
  { key: "brand", label: "Brand", group: INV, names: ["brand", "brand name", "manufacturer", "mfr", "mfg", "make", "maker"] },
  { key: "model", label: "Model", group: INV, names: ["model", "model name", "model number", "mpn", "manufacturer part number"] },
  { key: "caliber", label: "Caliber or gauge", group: INV, names: ["caliber", "calibre", "cal", "gauge"] },
  { key: "serial", label: "Serial number", group: INV, names: ["serial number", "serial", "s n", "sn"] },
  ...ITEM_FIELDS.slice(1),
  {
    key: "quantity", label: "Quantity on hand", group: INV,
    names: [
      "quantity", "qty", "quantity on hand", "qty on hand", "on hand", "onhand", "qoh", "in stock", "stock", "count", "units",
      "inventory", "available", "qty available", "stock qty", "current stock",
    ],
  },
  {
    key: "reorder_point", label: "Reorder when at or below", group: INV,
    names: ["reorder point", "reorder level", "reorder at", "reorder", "min qty", "minimum qty", "min stock", "minimum", "min", "par level", "par", "low stock alert"],
  },
  { key: "received", label: "Date received", group: INV, names: ["date received", "received date", "received", "received on", "date added", "date in", "last received", "purchase date"] },
  { key: "archived", label: "Archived (left out)", group: INV, names: ["archived", "inactive", "discontinued", "deleted"] },
];

const FIREARM_ITEM_FIELDS: FieldDef[] = [
  { key: "kind", label: "Kind (rows that aren't firearms are left out)", group: INV, names: ["kind", "item kind", "item type", "product type", "department", "dept"] },
  {
    key: "quantity", label: "Quantity (rows with 0 are left out)", group: INV,
    names: ["quantity", "qty", "qty on hand", "quantity on hand", "qoh", "count", "units", "stock qty"],
  },
  { key: "brand", label: "Brand in inventory (if not the manufacturer)", group: INV, names: ["inventory brand"] },
  ...ITEM_FIELDS,
];

const CATALOG: Record<ImportKind, FieldDef[]> = {
  firearms: [...BOOK_FIELDS, ...FIREARM_ITEM_FIELDS],
  stock: STOCK_FIELDS,
};

/** The fields a list can fill, in the order they're offered. */
export function fieldsFor(kind: ImportKind): FieldDef[] {
  return CATALOG[kind];
}

export function fieldDef(kind: ImportKind, key: FieldKey): FieldDef | undefined {
  return CATALOG[kind].find((f) => f.key === key);
}

/** Fields that need a column, as groups: any one column in a group will do. */
export function requiredGroups(kind: ImportKind, toBook: boolean): { label: string; any: FieldKey[] }[] {
  if (kind === "stock") return [{ label: "Item name", any: ["name", "brand", "model"] }];
  if (!toBook) return [{ label: "Serial number", any: ["serial"] }, { label: "Item name (or manufacturer and model)", any: ["name", "manufacturer", "model"] }];
  return [
    { label: "Manufacturer", any: ["manufacturer"] },
    { label: "Model", any: ["model"] },
    { label: "Serial number", any: ["serial"] },
    { label: "Type", any: ["type"] },
    { label: "Caliber or gauge", any: ["caliber"] },
    { label: "Date received", any: ["received"] },
    { label: "Received from (name)", any: ["from_name", "from_business", "from_first", "from_last", "from_combined"] },
    { label: "Received from (address or license number)", any: ["from_address", "from_street", "from_city", "from_license", "from_address_or_license", "from_combined"] },
  ];
}
