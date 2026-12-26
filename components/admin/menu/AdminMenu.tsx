"use client";

import { useEffect, useRef, useState } from "react";
import { handleAdminAuthFailure } from "@/lib/adminResponse";
import {
	buildAdminMenuSections,
	ProductActionQueue,
	splitMenuProducts,
	type AdminMenuCategory,
	type AdminMenuProduct,
} from "@/lib/adminMenu";
import { MenuProductCard, PastFlavorCard } from "./MenuProductCard";
import { AddProductAction } from "./AddProductAction";
import { ProductForm, type ProductValues } from "./ProductForm";

type View = "current" | "past";

async function responseError(response: Response, fallback: string) {
	const authError = handleAdminAuthFailure(response);
	if (authError) return authError;
	const body = await response.json().catch(() => ({}));
	return (body as { error?: string }).error ?? fallback;
}

export function AdminMenu() {
	const [products, setProducts] = useState<AdminMenuProduct[]>([]);
	const [categories, setCategories] = useState<AdminMenuCategory[]>([]);
	const [view, setView] = useState<View>("current");
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [productErrors, setProductErrors] = useState<Record<string, string>>({});
	const [pending, setPending] = useState<Record<string, number>>({});
	const [editing, setEditing] = useState<AdminMenuProduct | null | undefined>(undefined);
	const queue = useRef(new ProductActionQueue());

	async function loadMenu() {
		setLoading(true);
		setLoadError(null);
		try {
			const [productsResponse, categoriesResponse] = await Promise.all([
				fetch("/api/admin/products"),
				fetch("/api/admin/categories"),
			]);
			if (!productsResponse.ok) throw new Error(await responseError(productsResponse, "Menu could not be loaded."));
			if (!categoriesResponse.ok) throw new Error(await responseError(categoriesResponse, "Categories could not be loaded."));
			const [productData, categoryData] = await Promise.all([productsResponse.json(), categoriesResponse.json()]);
			setProducts(Array.isArray(productData) ? productData : []);
			setCategories(Array.isArray(categoryData) ? categoryData : []);
		} catch (error) {
			setLoadError(error instanceof Error ? error.message : "Menu could not be loaded. Please try again.");
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		if (new URLSearchParams(window.location.search).get("view") === "past") setView("past");
		void loadMenu();
	}, []);

	function chooseView(nextView: View) {
		setView(nextView);
		window.history.replaceState(null, "", nextView === "past" ? "/admin/menu?view=past" : "/admin/menu");
	}

	function updateProduct(saved: AdminMenuProduct) {
		setProducts((current) => current.map((product) => product.id === saved.id ? {
			...saved,
			soldCount: saved.soldCount ?? product.soldCount,
			demandCount: saved.demandCount ?? product.demandCount,
			currentDemandCount: saved.currentDemandCount ?? product.currentDemandCount,
		} : product));
	}

	async function createCategory(name: string): Promise<AdminMenuCategory> {
		const response = await fetch("/api/admin/categories", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ name }),
		});
		if (!response.ok) throw new Error(await responseError(response, "Category could not be saved."));
		const category = await response.json() as AdminMenuCategory;
		setCategories((current) => current.some((existing) => existing.id === category.id) ? current : [...current, category]);
		return category;
	}

	async function refreshProduct(productId: string) {
		try {
			const response = await fetch("/api/admin/products");
			if (!response.ok) return null;
			const fresh = (await response.json()) as AdminMenuProduct[];
			const product = fresh.find((candidate) => candidate.id === productId);
			if (!product) return null;
			updateProduct(product);
			return product.quantityOnHand;
		} catch {
			return null;
		}
	}

	function mutateStock(productId: string, path: string, body: object): Promise<number | null> {
		setProductErrors((current) => ({ ...current, [productId]: "" }));
		setPending((current) => ({ ...current, [productId]: (current[productId] ?? 0) + 1 }));
		let savedQuantity: number | null = null;
		return queue.current.enqueue(productId, async () => {
			try {
				const response = await fetch(path, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				});
				if (!response.ok) {
					const message = await responseError(response, "Quantity could not be updated.");
					savedQuantity = await refreshProduct(productId);
					setProductErrors((current) => ({ ...current, [productId]: `${message} The change was not saved. Please check the quantity and try again.` }));
					return;
				}
				const inventory = await response.json() as { quantity_on_hand: number };
				savedQuantity = inventory.quantity_on_hand;
				setProducts((current) => current.map((product) => product.id === productId
					? { ...product, quantityOnHand: inventory.quantity_on_hand }
					: product));
				setProductErrors((current) => ({ ...current, [productId]: "" }));
			} catch {
				savedQuantity = await refreshProduct(productId);
				setProductErrors((current) => ({ ...current, [productId]: "Quantity could not be confirmed. Check your connection and the quantity before trying again." }));
			} finally {
				setPending((current) => ({ ...current, [productId]: Math.max(0, (current[productId] ?? 1) - 1) }));
			}
		}).then(() => savedQuantity);
	}

	function adjust(productId: string, delta: number) {
		return mutateStock(productId, "/api/admin/inventory/adjust", { product_id: productId, delta }).then(() => undefined);
	}

	function setQuantity(productId: string, quantity: number) {
		return mutateStock(productId, "/api/admin/inventory", { product_id: productId, quantity_on_hand: quantity });
	}

	async function saveProduct(values: ProductValues, product: AdminMenuProduct | null) {
		if (!product) throw new Error("Choose a product to edit.");
		const response = await fetch(`/api/admin/products/${encodeURIComponent(product.id)}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(values),
		});
		if (!response.ok) throw new Error(await responseError(response, "Product could not be saved."));
		const saved = await response.json() as AdminMenuProduct;
		setProducts((current) => current.map((candidate) => candidate.id === saved.id ? {
				...saved,
				soldCount: saved.soldCount ?? candidate.soldCount,
				demandCount: saved.demandCount ?? candidate.demandCount,
				currentDemandCount: saved.currentDemandCount ?? candidate.currentDemandCount,
			} : candidate));
		return saved;
	}

	function addCreatedProduct(saved: AdminMenuProduct) {
		setProducts((current) => {
			const created = {
				...saved,
				soldCount: saved.soldCount ?? 0,
				demandCount: saved.demandCount ?? 0,
				currentDemandCount: saved.currentDemandCount ?? 0,
			};
			return current.some((product) => product.id === saved.id)
				? current.map((product) => product.id === saved.id ? created : product)
				: [...current, created];
		});
		chooseView("current");
	}

	async function archive(product: AdminMenuProduct) {
		if (!window.confirm(`Archive ${product.name}?\n\nIt will leave the current menu but remain in Past Flavors.`)) return;
		setProductErrors((current) => ({ ...current, [product.id]: "" }));
		try {
			const response = await fetch(`/api/admin/products/${encodeURIComponent(product.id)}/archive`, { method: "POST" });
			if (!response.ok) {
				const message = await responseError(response, "This product could not be archived. Please try again.");
				setProductErrors((current) => ({ ...current, [product.id]: message }));
				return;
			}
			updateProduct(await response.json());
		} catch {
			setProductErrors((current) => ({ ...current, [product.id]: "This product could not be archived. Check your connection and try again." }));
		}
	}

	async function restore(product: AdminMenuProduct) {
		setProductErrors((current) => ({ ...current, [product.id]: "" }));
		const productPath = `/api/admin/products/${encodeURIComponent(product.id)}`;
		try {
			const unarchiveResponse = await fetch(`${productPath}/unarchive`, { method: "POST" });
			if (!unarchiveResponse.ok) {
				const message = await responseError(unarchiveResponse, "This flavor could not be restored. Please try again.");
				setProductErrors((current) => ({ ...current, [product.id]: message }));
				return;
			}
			const restored = await unarchiveResponse.json() as AdminMenuProduct;
			const resetResponse = await fetch("/api/admin/inventory", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ product_id: product.id, quantity_on_hand: 0 }),
			});
			if (!resetResponse.ok) {
				await fetch(`${productPath}/archive`, { method: "POST" }).catch(() => undefined);
				await refreshProduct(product.id);
				const message = await responseError(resetResponse, "This flavor could not be restored safely. Please try again.");
				setProductErrors((current) => ({ ...current, [product.id]: message }));
				return;
			}
			updateProduct({ ...restored, quantityOnHand: 0 });
			chooseView("current");
		} catch {
			await refreshProduct(product.id);
			setProductErrors((current) => ({ ...current, [product.id]: "This flavor could not be restored. Check your connection and try again." }));
		}
	}

	const views = splitMenuProducts(products);
	const sections = {
		active: buildAdminMenuSections(categories, views.active),
		archived: buildAdminMenuSections(categories, views.archived),
	};
	if (loading) return <p className="py-10 text-center text-muted" role="status">Loading menu…</p>;
	if (loadError) return <div className="py-8"><p className="rounded-lg bg-berry/10 px-4 py-3 text-berry" role="alert">{loadError}</p><button className="btn-primary mt-4" onClick={() => void loadMenu()}>Try Again</button></div>;

	return (
		<>
			<div className="flex items-start justify-between gap-3">
				<div><h1 className="font-display text-2xl font-semibold text-cocoa">Menu Management</h1><p className="mt-1 text-sm text-muted">Adjust stock or expand a product to manage its details.</p></div>
				<AddProductAction categories={categories} onCreateCategory={createCategory} onCreated={addCreatedProduct} />
			</div>
			<div className="mt-6 grid grid-cols-2 rounded-button border border-crust bg-wheat p-1" role="tablist" aria-label="Menu views">
				<button type="button" role="tab" aria-selected={view === "current"} className={`min-h-11 rounded-lg px-3 font-semibold ${view === "current" ? "bg-cream text-cocoa shadow-soft" : "text-muted"}`} onClick={() => chooseView("current")}>Current Menu ({views.active.length})</button>
				<button type="button" role="tab" aria-selected={view === "past"} className={`min-h-11 rounded-lg px-3 font-semibold ${view === "past" ? "bg-cream text-cocoa shadow-soft" : "text-muted"}`} onClick={() => chooseView("past")}>Past Flavors ({views.archived.length})</button>
			</div>
			<section className="mt-5 grid gap-7" aria-label={view === "current" ? "Current menu" : "Past Flavors"}>
				{(view === "current" ? sections.active : sections.archived).map((section) => (
					<section key={section.category.id} aria-labelledby={`${view}-category-${section.category.id}`}>
						<h2 id={`${view}-category-${section.category.id}`} className="mb-3 font-display text-xl font-semibold text-cocoa">{section.category.name}</h2>
						<div className="grid gap-4">
							{view === "current"
								? section.products.map((product) => <MenuProductCard key={product.id} product={product} pending={pending[product.id]} error={productErrors[product.id]} onSet={(quantity) => setQuantity(product.id, quantity)} onAdjust={(delta) => adjust(product.id, delta)} onEdit={() => setEditing(product)} onArchive={() => void archive(product)} />)
								: section.products.map((product) => <PastFlavorCard key={product.id} product={product} error={productErrors[product.id]} onEdit={() => setEditing(product)} onRestore={() => void restore(product)} />)}
						</div>
					</section>
				))}
				{(view === "current" ? views.active : views.archived).length === 0 && <p className="card-warm p-5 text-muted">{view === "current" ? "No products are on the current menu yet." : "No Past Flavors yet."}</p>}
			</section>
			{editing && <ProductForm key={editing.id} product={editing} categories={categories} onCancel={() => setEditing(undefined)} onCreateCategory={createCategory} onSave={saveProduct} onProductSaved={updateProduct} onComplete={() => setEditing(undefined)} />}
		</>
	);
}
