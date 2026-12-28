import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";

export const categoriesCol = () => getDB().collection("categories");
export const listingsCol = () => getDB().collection("listings");

export const DEFAULT_CATEGORIES = [
  { name: "Electronics", description: "Phones, laptops, TVs and gadgets", image: "https://images.unsplash.com/photo-1498049794561-7780e7231661?w=800&q=80" },
  { name: "Furniture", description: "Beds, tables, sofas and storage", image: "https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=800&q=80" },
  { name: "Vehicles", description: "Cars, motorbikes and bicycles", image: "https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=800&q=80" },
  { name: "Books", description: "Textbooks, novels and exam prep", image: "https://images.unsplash.com/photo-1512820790803-83ca734da794?w=800&q=80" },
  { name: "Fashion", description: "Clothing, shoes and accessories", image: "https://images.unsplash.com/photo-1483985988355-763728e1935b?w=800&q=80" },
  { name: "Home Appliances", description: "Fridge, washer, kitchen essentials", image: "https://images.unsplash.com/photo-1556911220-bff31c812dba?w=800&q=80" },
];

export async function ensureSeedCategories() {
  const count = await categoriesCol().countDocuments();
  if (!count) {
    const now = new Date();
    await categoriesCol().insertMany(DEFAULT_CATEGORIES.map((c) => ({ ...c, isActive: true, createdAt: now, updatedAt: now })));
  }
}

export const getCategoryById = (id) => categoriesCol().findOne({ _id: new ObjectId(id) });
