// @vitest-environment jsdom

import { useState } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminMenuCategory, AdminMenuProduct } from "@/lib/adminMenu";
import { ProductForm } from "./ProductForm";

const cakes = { id: "cakes", name: "Cakes", sortOrder: 10 };
const pies = { id: "pies", name: "Pies", sortOrder: 20 };

function savedProduct(categoryId = "pies"): AdminMenuProduct {
	return {
		id: "apple-pie", categoryId, name: "Apple Pie", description: "", priceCents: 450,
		image: null, maxPerOrder: 12, isArchived: false, sortOrder: 10, quantityOnHand: 0,
		soldCount: 0, demandCount: 0, currentDemandCount: 0,
	};
}

async function fillNewProduct(user: ReturnType<typeof userEvent.setup>) {
	await user.type(screen.getByLabelText("Name"), "Apple Pie");
	await user.type(screen.getByLabelText("Price"), "4.50");
	await user.selectOptions(screen.getByRole("combobox", { name: "Category" }), "New category…");
}

describe("ProductForm category creation", () => {
	afterEach(cleanup);

	it("allows a new category when the catalog is empty and requires its name", async () => {
		const onCreateCategory = vi.fn();
		const onSave = vi.fn();
		const user = userEvent.setup();
		render(<ProductForm product={null} categories={[]} onCancel={vi.fn()} onCreateCategory={onCreateCategory} onSave={onSave} onProductSaved={vi.fn()} onComplete={vi.fn()} />);

		expect((screen.getByRole("combobox", { name: "Category" }) as HTMLSelectElement).selectedOptions[0].textContent).toBe("New category…");
		await user.type(screen.getByLabelText("Name"), "Apple Pie");
		await user.type(screen.getByLabelText("Price"), "4.50");
		await user.click(screen.getByRole("button", { name: "Save Product" }));
		expect((screen.getByLabelText("New category name") as HTMLInputElement).validity.valueMissing).toBe(true);
		expect(onCreateCategory).not.toHaveBeenCalled();
		expect(onSave).not.toHaveBeenCalled();
	});

	it("rejects a category name already present in the dropdown", async () => {
		const onCreateCategory = vi.fn();
		const onSave = vi.fn();
		const user = userEvent.setup();
		render(<ProductForm product={null} categories={[cakes]} onCancel={vi.fn()} onCreateCategory={onCreateCategory} onSave={onSave} onProductSaved={vi.fn()} onComplete={vi.fn()} />);

		await fillNewProduct(user);
		await user.type(screen.getByLabelText("New category name"), " cakes ");
		await user.click(screen.getByRole("button", { name: "Save Product" }));
		expect(await screen.findByRole("alert")).toHaveProperty("textContent", "This category already exists. Choose it from the list.");
		expect(onCreateCategory).not.toHaveBeenCalled();
		expect(onSave).not.toHaveBeenCalled();
	});

	it("keeps the form open if category creation fails", async () => {
		const onCreateCategory = vi.fn().mockRejectedValue(new Error("Category name already exists"));
		const onSave = vi.fn();
		const user = userEvent.setup();
		render(<ProductForm product={null} categories={[cakes]} onCancel={vi.fn()} onCreateCategory={onCreateCategory} onSave={onSave} onProductSaved={vi.fn()} onComplete={vi.fn()} />);

		await fillNewProduct(user);
		await user.type(screen.getByLabelText("New category name"), "Pies");
		await user.click(screen.getByRole("button", { name: "Save Product" }));
		expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Category name already exists");
		expect(screen.getByLabelText("New category name")).toBeTruthy();
		expect(onSave).not.toHaveBeenCalled();
	});

	it("retries a failed product save without creating the category again", async () => {
		const onCreateCategory = vi.fn().mockResolvedValue(pies);
		const onSave = vi.fn().mockRejectedValueOnce(new Error("Product could not be saved.")).mockResolvedValueOnce(savedProduct());
		const onComplete = vi.fn();
		function Form() {
			const [categories, setCategories] = useState<AdminMenuCategory[]>([cakes]);
			return <ProductForm
				product={null}
				categories={categories}
				onCancel={vi.fn()}
				onCreateCategory={async (name) => {
					const category = await onCreateCategory(name) as AdminMenuCategory;
					setCategories((current) => [...current, category]);
					return category;
				}}
				onSave={onSave}
				onProductSaved={vi.fn()}
				onComplete={onComplete}
			/>;
		}
		const user = userEvent.setup();
		render(<Form />);

		await fillNewProduct(user);
		await user.type(screen.getByLabelText("New category name"), "Pies");
		await user.click(screen.getByRole("button", { name: "Save Product" }));
		await screen.findByRole("alert");
		expect((screen.getByRole("combobox", { name: "Category" }) as HTMLSelectElement).value).toBe("pies");

		await user.click(screen.getByRole("button", { name: "Save Product" }));
		await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
		expect(onCreateCategory).toHaveBeenCalledOnce();
		expect(onSave).toHaveBeenCalledTimes(2);
		expect(onSave.mock.calls[0][0].categoryId).toBe("pies");
		expect(onSave.mock.calls[1][0].categoryId).toBe("pies");
	});
});
