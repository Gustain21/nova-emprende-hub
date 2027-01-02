import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import PagarProducto from "@/pages/PagarProducto";

const mocks = vi.hoisted(() => ({ open: vi.fn(), init: vi.fn(), invoke: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/paddle/paddleClient", () => ({ openPaddleCheckout: mocks.open, initPaddle: mocks.init }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from, functions: { invoke: mocks.invoke } } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/lib/region/useResolvedRegion", () => ({ useResolvedRegion: () => ({ country: "ES" }) }));
vi.mock("@/lib/pricing/paddlePriceIds", () => ({ usePaddlePriceId: () => "pri_fake" }));
vi.mock("@/lib/pricing/LocalizedPrice", () => ({ LocalizedPrice: () => null }));
vi.mock("@/components/Seo", () => ({ default: () => null }));
vi.mock("@/components/layout/Header", () => ({ default: () => null }));
vi.mock("@/components/layout/Footer", () => ({ default: () => null }));
vi.mock("@/lib/analytics/track", () => ({ trackBeginCheckout: vi.fn() }));

function Navigation() {
  const navigate = useNavigate();
  return <button onClick={() => navigate("?payment=success")}>Simular regreso</button>;
}
function mount(query = "", slug = "el-big-bang-de-los-negocios") {
  return render(<MemoryRouter initialEntries={[`/pagar/${slug}${query}`]}>
    <Routes><Route path="/pagar/:slug" element={<><PagarProducto /><Navigation /></>} /></Routes>
  </MemoryRouter>);
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.open.mockResolvedValue(undefined);
  mocks.init.mockResolvedValue({});
  const builder: any = {};
  builder.select = builder.eq = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(async () => ({ data: {
    id: "fake-product", slug: "el-big-bang-de-los-negocios", name: "El Big Bang de los Negocios",
    price: 19.99, currency: "EUR", paddle_price_id: "pri_fake",
  } }));
  mocks.from.mockReturnValue(builder);
  mocks.invoke.mockResolvedValue({ data: { transaction_id: "txn_fake", currency_code: "EUR", total_minor: "1999" }, error: null });
});

describe("retorno postpago: solo instrucciones, nunca concesión ni reapertura", () => {
  it.each(["el-big-bang-de-los-negocios", "pack-impulso"])("_ptxn abre una sola vez con slug %s", async (slug) => {
    mount("?_ptxn=txn_fake&email=fake%40example.com", slug);
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith("txn_fake", { productSlug: slug }));
    expect(mocks.open).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it.each(["success", "cancelled", "canceled"])("%s + _ptxn nunca abre ni crea una transacción", async (payment) => {
    mount(`?payment=${payment}&_ptxn=txn_fake`);
    if (payment === "success") {
      expect(await screen.findByRole("heading", { name: "Gracias por tu compra" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Continuar al pago con paddle" })).not.toBeInTheDocument();
    } else {
      expect(await screen.findByText(/Pago cancelado/)).toBeVisible();
      expect(await screen.findByRole("button", { name: "Continuar al pago con paddle" })).toBeEnabled();
    }
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.init).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.from.mock.calls.every(([table]) => table === "products")).toBe(true);
  });

  it("regreso dentro de la misma página quita el formulario y no vuelve a abrir", async () => {
    mount("?_ptxn=txn_fake");
    await waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Simular regreso" }));
    expect(await screen.findByRole("heading", { name: "Gracias por tu compra" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Continuar al pago con paddle" })).not.toBeInTheDocument();
    expect(mocks.open).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("formulario entrega slug y email normalizado al overlay existente", async () => {
    mount();
    const button = await screen.findByRole("button", { name: "Continuar al pago con paddle" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.change(screen.getByPlaceholderText("tu@email.com"), { target: { value: "Fake@Example.com" } });
    for (const checkbox of screen.getAllByRole("checkbox")) fireEvent.click(checkbox);
    fireEvent.click(button);
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith("txn_fake", {
      customerEmail: "fake@example.com", productSlug: "el-big-bang-de-los-negocios",
    }));
    expect(mocks.invoke).toHaveBeenCalledTimes(1); // mock local, ninguna petición real
  });

  it.each([false, true])("invitación opcional: desmarcada, no bloquea y envía %s", async (wanted) => {
    mount();
    const button = await screen.findByRole("button", { name: "Continuar al pago con paddle" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.change(screen.getByPlaceholderText("tu@email.com"), { target: { value: "fake@example.com" } });
    const promo = screen.getByRole("checkbox", { name: /Quiero que el correo de acceso incluya una invitación/ });
    expect(promo).not.toBeChecked();
    for (const c of screen.getAllByRole("checkbox")) if (c !== promo || wanted) fireEvent.click(c);
    fireEvent.click(button);
    await waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1));
    expect(mocks.invoke.mock.calls[0][1].body.promo_invitation).toBe(wanted);
  });
});
