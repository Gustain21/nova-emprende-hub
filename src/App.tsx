import { useEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import { initialAuthLinkError } from "@/lib/auth/authLinkError";
import Index from "./pages/Index";
import Contacto from "./pages/Contacto";
import Testimonios from "./pages/Testimonios";
import Login from "./pages/Login";
import Privacidad from "./pages/Privacidad";
import Terminos from "./pages/Terminos";
import AvisoLegal from "./pages/AvisoLegal";
import Cookies from "./pages/Cookies";
import Reembolsos from "./pages/Reembolsos";
import NotFound from "./pages/NotFound";
import Producto from "./pages/Producto";
import Registro from "./pages/Registro";
import ResetPassword from "./pages/ResetPassword";
import Checkout from "./pages/Checkout";
import PagarProducto from "./pages/PagarProducto";
import { usePageViews } from "@/lib/analytics/usePageViews";

// Zona privada de clientes (Fase 1 — mock)
import { AuthProvider } from "./lib/auth/AuthProvider";
import { RegionProvider } from "./lib/region/RegionContext";
import DevCountrySwitcher from "./components/dev/DevCountrySwitcher";
import CookieConsent from "./components/consent/CookieConsent";
import ProtectedRoute from "./components/app/ProtectedRoute";
import AppLayout from "./components/app/AppLayout";
import Dashboard from "./pages/app/Dashboard";
import Biblioteca from "./pages/app/Biblioteca";
import ProductoPrivado from "./pages/app/ProductoPrivado";
import Descargas from "./pages/app/Descargas";
import Apps from "./pages/app/Apps";
import AppDetalle from "./pages/app/AppDetalle";
import Compras from "./pages/app/Compras";
import Cuenta from "./pages/app/Cuenta";
import DashboardFinanciero from "./pages/app/DashboardFinanciero";
import Bitacora from "./pages/app/Bitacora";
import GuiaPrompts from "./pages/app/GuiaPrompts";
import Planner from "./pages/app/Planner";

const queryClient = new QueryClient();

// Legacy redirect: /app/* → /clientes/* (con remapeo de subrutas renombradas)
const LegacyAppRedirect = () => {
  const { pathname, search, hash } = useLocation();
  let target = pathname.replace(/^\/app/, "/clientes");
  target = target
    .replace(/^\/clientes\/biblioteca/, "/clientes/mis-productos")
    .replace(/^\/clientes\/apps/, "/clientes/herramientas")
    .replace(/^\/clientes\/compras\b/, "/clientes/compras-facturas")
    .replace(/^\/clientes\/plan-financiero/, "/clientes/herramientas/dashboard-financiero")
    .replace(/^\/clientes\/herramientas\/plan-financiero/, "/clientes/herramientas/dashboard-financiero");
  return <Navigate to={target + search + hash} replace />;
};

const ScrollToTop = () => {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    // Enlaces directos a una sección (p. ej. /#ecosistema desde un correo).
    const section = hash ? document.getElementById(hash.slice(1)) : null;
    if (!section) {
      window.scrollTo(0, 0);
      return;
    }
    // Las portadas de encima cargan después y desplazan la sección: se realinea unos
    // segundos, salvo que la persona empiece a moverse por la página.
    const align = new ResizeObserver(() => section.scrollIntoView());
    align.observe(document.body);
    const stop = () => align.disconnect();
    const timer = window.setTimeout(stop, 4000);
    const gestures = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    gestures.forEach((g) => window.addEventListener(g, stop, { once: true, passive: true }));
    return () => {
      stop();
      window.clearTimeout(timer);
      gestures.forEach((g) => window.removeEventListener(g, stop));
    };
    // Solo al cambiar de página: dentro de la misma, el navegador ya sigue el ancla.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  return null;
};

/** page_view en cada cambio real de ruta (solo con consentimiento analítico). */
const AnalyticsRouteTracker = () => {
  usePageViews();
  return null;
};

/** Enlace de email caducado/inválido → /login con aviso (sin arrastrar el fragmento). */
let authLinkErrorHandled = false;
const AuthLinkErrorRedirect = () => {
  const navigate = useNavigate();
  useEffect(() => {
    if (authLinkErrorHandled || !initialAuthLinkError) return;
    authLinkErrorHandled = true;
    navigate(`/login?enlace=${initialAuthLinkError}`, { replace: true });
  }, [navigate]);
  return null;
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <AuthProvider>
          <RegionProvider>
          <ScrollToTop />
          <AnalyticsRouteTracker />
          <AuthLinkErrorRedirect />
          <Routes>
            {/* Públicas — intactas */}
            <Route path="/" element={<Index />} />
            <Route path="/contacto" element={<Contacto />} />
            <Route path="/testimonios" element={<Testimonios />} />
            <Route path="/login" element={<Login />} />
            <Route path="/registro" element={<Registro />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/privacidad" element={<Privacidad />} />
            <Route path="/terminos" element={<Terminos />} />
            <Route path="/aviso-legal" element={<AvisoLegal />} />
            <Route path="/cookies" element={<Cookies />} />
            <Route path="/reembolsos" element={<Reembolsos />} />
            <Route path="/producto/:id" element={<Producto />} />
            <Route path="/checkout/:productSlug" element={<Checkout />} />
            <Route path="/pagar/:slug" element={<PagarProducto />} />

            {/* Zona privada de clientes — rutas comerciales /clientes */}
            <Route
              path="/clientes"
              element={
                <ProtectedRoute>
                  <AppLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Dashboard />} />
              <Route path="mis-productos" element={<Biblioteca />} />
              <Route path="mis-productos/:productId" element={<ProductoPrivado />} />
              <Route path="descargas" element={<Descargas />} />
              <Route path="herramientas" element={<Apps />} />
              {/* Legacy: la antigua demo redirige al Dashboard real */}
              <Route path="herramientas/plan-financiero" element={<Navigate to="/clientes/herramientas/dashboard-financiero" replace />} />
              <Route path="herramientas/:appId" element={<AppDetalle />} />
              <Route path="compras-facturas" element={<Compras />} />
              <Route path="cuenta" element={<Cuenta />} />
            </Route>

            {/* Herramientas a pantalla completa (sin sidebar del área cliente) */}
            <Route
              path="/clientes/herramientas/bitacora-del-capitan"
              element={
                <ProtectedRoute>
                  <Bitacora />
                </ProtectedRoute>
              }
            />
            <Route
              path="/clientes/herramientas/guia-de-prompts/*"
              element={
                <ProtectedRoute>
                  <GuiaPrompts />
                </ProtectedRoute>
              }
            />
            <Route
              path="/clientes/herramientas/dashboard-financiero"
              element={
                <ProtectedRoute>
                  <DashboardFinanciero />
                </ProtectedRoute>
              }
            />
            <Route
              path="/clientes/herramientas/planner-ejecucion-90-dias"
              element={
                <ProtectedRoute>
                  <Planner />
                </ProtectedRoute>
              }
            />



            {/* Compatibilidad: rutas internas antiguas /app/* redirigen a /clientes/* */}
            <Route path="/app/*" element={<LegacyAppRedirect />} />
            <Route path="/app" element={<LegacyAppRedirect />} />

            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
          <DevCountrySwitcher />
          <CookieConsent />
          </RegionProvider>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>

  </QueryClientProvider>
);

export default App;
