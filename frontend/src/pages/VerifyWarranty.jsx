import { useState, useEffect, useRef } from "react";
import { useParams, Link } from "react-router-dom";
import axios from "axios";
import { toast } from "sonner";
import { QRCodeSVG } from "qrcode.react";
import { motion } from "framer-motion";
import { useAuth } from "@/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Shield,
  CheckCircle,
  XCircle,
  AlertTriangle,
  User,
  Car,
  Calendar,
  Clock,
  Droplets,
  RotateCcw,
} from "lucide-react";

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

export default function VerifyWarranty() {
  const { code } = useParams();
  const { user, loading: authLoading } = useAuth();
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [washUpdating, setWashUpdating] = useState(false);
  const [autoWashBanner, setAutoWashBanner] = useState(null);
  const [showBannerUndo, setShowBannerUndo] = useState(false);
  const autoWashAttemptedForIdRef = useRef(null);
  const undoTimerRef = useRef(null);

  const isStaffLoggedIn = Boolean(user && localStorage.getItem("token"));

  useEffect(() => {
    setLoading(true);
    setAutoWashBanner(null);
    setShowBannerUndo(false);
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    verifyWarranty();
  }, [code]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const verifyWarranty = async () => {
    try {
      const response = await axios.get(`${API}/verify/${code}`);
      setResult(response.data);
    } catch (error) {
      setResult({
        is_valid: false,
        warranty: null,
        message: "Failed to verify warranty. Please try again.",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleMarkWashDone = async () => {
    if (!warranty?.id) return;
    setWashUpdating(true);
    try {
      const token = localStorage.getItem("token");
      const response = await axios.post(
        `${API}/warranties/${warranty.id}/washes`,
        {},
        { headers: { Authorization: `Bearer ${token}` } }
      );
      setResult((prev) => ({
        ...prev,
        warranty: {
          ...prev.warranty,
          free_washes_total: response.data.free_washes_total,
          wash_valid_till: response.data.wash_valid_till,
          washes: response.data.washes,
        },
      }));
      toast.success("Wash marked as done!");
    } catch (error) {
      toast.error(error.response?.data?.detail || "Failed to record wash");
    } finally {
      setWashUpdating(false);
    }
  };

  const handleUndoLastWash = async () => {
    if (!warranty?.id) return;
    setWashUpdating(true);
    try {
      const token = localStorage.getItem("token");
      const response = await axios.delete(
        `${API}/warranties/${warranty.id}/washes/last`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      setResult((prev) => ({
        ...prev,
        warranty: {
          ...prev.warranty,
          free_washes_total: response.data.free_washes_total,
          wash_valid_till: response.data.wash_valid_till,
          washes: response.data.washes,
        },
      }));
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      setShowBannerUndo(false);
      setAutoWashBanner(null);
      toast.success("Last wash undone");
    } catch (error) {
      toast.error(error.response?.data?.detail || "Failed to undo wash");
    } finally {
      setWashUpdating(false);
    }
  };

  const warranty = result?.warranty;
  const freeWashesTotal = Number(warranty?.free_washes_total || 0);
  const washHistory = Array.isArray(warranty?.washes) ? warranty.washes : [];
  const washesUsed = washHistory.length;
  const washesRemaining = Math.max(0, freeWashesTotal - washesUsed);
  const washValidDateStr = warranty?.wash_valid_till?.slice(0, 10) || "";
  const todayUtcDateStr = new Date().toISOString().slice(0, 10);
  const isWashValidityExpired = Boolean(washValidDateStr && todayUtcDateStr > washValidDateStr);
  const markWashDisabledReason = isWashValidityExpired
    ? "Wash validity expired"
    : washesRemaining <= 0
    ? "No free washes remaining"
    : "";
  const newestWashesFirst = [...washHistory].reverse();

  useEffect(() => {
    if (loading || authLoading || !isStaffLoggedIn || !warranty?.id) {
      return;
    }
    if (freeWashesTotal <= 0 || washesRemaining <= 0 || isWashValidityExpired) {
      return;
    }
    if (autoWashAttemptedForIdRef.current === warranty.id) {
      return;
    }
    autoWashAttemptedForIdRef.current = warranty.id;

    const recordWashOnScan = async () => {
      setWashUpdating(true);
      try {
        const token = localStorage.getItem("token");
        const response = await axios.post(
          `${API}/warranties/${warranty.id}/washes`,
          {},
          { headers: { Authorization: `Bearer ${token}` } }
        );
        setResult((prev) => ({
          ...prev,
          warranty: {
            ...prev.warranty,
            free_washes_total: response.data.free_washes_total,
            wash_valid_till: response.data.wash_valid_till,
            washes: response.data.washes,
          },
        }));
        setAutoWashBanner({
          type: "success",
          message: `Wash recorded. Remaining: ${response.data.washes_remaining}`,
        });
        setShowBannerUndo(true);
        if (undoTimerRef.current) {
          clearTimeout(undoTimerRef.current);
        }
        undoTimerRef.current = setTimeout(() => {
          setShowBannerUndo(false);
          undoTimerRef.current = null;
        }, 10000);
      } catch (error) {
        setAutoWashBanner({
          type: "error",
          message: error.response?.data?.detail || "Could not record wash",
        });
        setShowBannerUndo(false);
      } finally {
        setWashUpdating(false);
      }
    };

    recordWashOnScan();
  }, [
    loading,
    authLoading,
    isStaffLoggedIn,
    warranty?.id,
    freeWashesTotal,
    washesRemaining,
    isWashValidityExpired,
  ]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050505] flex items-center justify-center">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="text-center"
        >
          <Shield className="w-16 h-16 text-[#E53935] mx-auto animate-pulse" />
          <p className="text-[#A1A1AA] mt-4">Verifying warranty...</p>
        </motion.div>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="min-h-screen bg-[#050505] flex items-center justify-center p-6">
        <div className="text-center">
          <XCircle className="w-16 h-16 text-[#EF4444] mx-auto mb-4" />
          <h2 className="font-['Chivo'] text-2xl font-black text-white uppercase tracking-wider">
            Verification Failed
          </h2>
          <p className="text-[#EF4444] mt-2">Unable to verify warranty. Please try again.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050505] relative overflow-hidden">
      {/* Background */}
      <div
        className="absolute inset-0 bg-cover bg-center opacity-20"
        style={{
          backgroundImage:
            "url('https://images.unsplash.com/photo-1637300417161-bff1e04ea9f6?crop=entropy&cs=srgb&fm=jpg&ixid=M3w3NTY2NzF8MHwxfHNlYXJjaHwzfHxsdXh1cnklMjBzcG9ydHMlMjBjYXIlMjBkYXJrJTIwYmFja2dyb3VuZCUyMHN0dWRpbyUyMGxpZ2h0fGVufDB8fHx8MTc2NTQ0NTQ3OXww&ixlib=rb-4.1.0&q=85')",
        }}
      />
      <div className="absolute inset-0 bg-gradient-to-b from-[#050505] via-transparent to-[#050505]" />

      <div className="relative z-10 min-h-screen p-6 md:p-12">
        <div className="max-w-4xl mx-auto">
          {/* Logo */}
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-center mb-12"
          >
            <Link to="/">
              <img 
                src="/logo.jpg"
                alt="D-Fence Logo"
                className="w-32 h-32 mx-auto object-contain mb-2"
              />
              <p className="text-[#A1A1AA] mt-1 font-['Manrope'] text-sm tracking-widest uppercase">
                Warranty Verification
              </p>
            </Link>
          </motion.div>

          {/* Auto-Wash Banner */}
          {autoWashBanner && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              data-testid="auto-wash-banner"
              className={`mb-6 p-4 border flex items-center justify-between gap-4 ${
                autoWashBanner.type === "success"
                  ? "bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]"
                  : "bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]"
              }`}
            >
              <div className="flex items-center gap-3">
                {autoWashBanner.type === "success" ? (
                  <CheckCircle className="w-5 h-5 shrink-0" />
                ) : (
                  <AlertTriangle className="w-5 h-5 shrink-0" />
                )}
                <span className="font-medium text-sm sm:text-base text-white">
                  {autoWashBanner.message}
                </span>
              </div>
              {autoWashBanner.type === "success" && showBannerUndo && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="banner-undo-wash-btn"
                  disabled={washUpdating}
                  onClick={handleUndoLastWash}
                  className="border-[#10B981]/50 text-white hover:bg-[#10B981]/20 bg-transparent rounded-none shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                  Undo
                </Button>
              )}
            </motion.div>
          )}

          {/* Result Card */}
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.2 }}
          >
            <Card className="bg-black/40 backdrop-blur-xl border-white/10 rounded-none overflow-hidden">
              {/* Status Header */}
              <div
                className={`p-8 text-center ${
                  result?.is_valid
                    ? "bg-[#10B981]/10 border-b border-[#10B981]/20"
                    : warranty?.status === "expired"
                    ? "bg-[#EF4444]/10 border-b border-[#EF4444]/20"
                    : "bg-[#EF4444]/10 border-b border-[#EF4444]/20"
                }`}
              >
                {result?.is_valid ? (
                  <motion.div
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ type: "spring", delay: 0.4 }}
                  >
                    <CheckCircle className="w-20 h-20 text-[#10B981] mx-auto mb-4" />
                    <h2 className="font-['Chivo'] text-2xl font-black text-white uppercase tracking-wider">
                      Warranty Verified
                    </h2>
                    <p className="text-[#10B981] mt-2">{result.message}</p>
                  </motion.div>
                ) : warranty?.status === "expired" ? (
                  <motion.div
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ type: "spring", delay: 0.4 }}
                  >
                    <AlertTriangle className="w-20 h-20 text-[#F59E0B] mx-auto mb-4" />
                    <h2 className="font-['Chivo'] text-2xl font-black text-white uppercase tracking-wider">
                      Warranty Expired
                    </h2>
                    <p className="text-[#F59E0B] mt-2">{result.message}</p>
                  </motion.div>
                ) : (
                  <motion.div
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ type: "spring", delay: 0.4 }}
                  >
                    <XCircle className="w-20 h-20 text-[#EF4444] mx-auto mb-4" />
                    <h2 className="font-['Chivo'] text-2xl font-black text-white uppercase tracking-wider">
                      Verification Failed
                    </h2>
                    <p className="text-[#EF4444] mt-2">{result.message}</p>
                  </motion.div>
                )}
              </div>

              {warranty && (
                <CardContent className="p-8">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
                    {/* Warranty Details */}
                    <div className="md:col-span-8 space-y-8">
                      {/* Warranty Code */}
                      <div className="text-center md:text-left">
                        <p className="text-[#A1A1AA] text-xs uppercase tracking-widest mb-1">
                          Certificate Number
                        </p>
                        <p className="font-['Chivo'] text-2xl font-black text-[#E53935]">
                          {warranty.warranty_code}
                        </p>
                      </div>

                      {/* Customer */}
                      <div>
                        <div className="flex items-center gap-2 mb-4">
                          <User className="w-4 h-4 text-[#E53935]" />
                          <h3 className="text-[#E53935] text-xs uppercase tracking-widest font-bold">
                            Customer
                          </h3>
                        </div>
                        <p className="text-white text-lg">{warranty.customer_name}</p>
                      </div>

                      {/* Vehicle */}
                      <div>
                        <div className="flex items-center gap-2 mb-4">
                          <Car className="w-4 h-4 text-[#B8860B]" />
                          <h3 className="text-[#B8860B] text-xs uppercase tracking-widest font-bold">
                            Vehicle
                          </h3>
                        </div>
                        <p className="text-white text-lg">
                          {warranty.vehicle_year} {warranty.vehicle_make} {warranty.vehicle_model}
                        </p>
                        {warranty.vehicle_color && (
                          <p className="text-[#A1A1AA]">{warranty.vehicle_color}</p>
                        )}
                      </div>

                      {/* Protection */}
                      <div className="grid grid-cols-2 gap-6">
                        <div>
                          <div className="flex items-center gap-2 mb-2">
                            <Shield className="w-4 h-4 text-[#10B981]" />
                            <h3 className="text-[#10B981] text-xs uppercase tracking-widest font-bold">
                              Service Type
                            </h3>
                          </div>
                          <p className="text-white">{warranty.service_type || "PPF"}</p>
                        </div>
                        <div>
                          <div className="flex items-center gap-2 mb-2">
                            <Shield className="w-4 h-4 text-[#B8860B]" />
                            <h3 className="text-[#B8860B] text-xs uppercase tracking-widest font-bold">
                              Product Brand
                            </h3>
                          </div>
                          <p className="text-white">{warranty.ppf_product}</p>
                        </div>
                        <div>
                          <div className="flex items-center gap-2 mb-2">
                            <Shield className="w-4 h-4 text-[#A1A1AA]" />
                            <h3 className="text-[#A1A1AA] text-xs uppercase tracking-widest font-bold">
                              Film Thickness
                            </h3>
                          </div>
                          <p className="text-white">{warranty.ppf_thickness || "N/A"}</p>
                        </div>
                        <div>
                          <div className="flex items-center gap-2 mb-2">
                            <Clock className="w-4 h-4 text-[#A1A1AA]" />
                            <h3 className="text-[#A1A1AA] text-xs uppercase tracking-widest font-bold">
                              Coverage & Warranty
                            </h3>
                          </div>
                          <p className="text-white">{warranty.ppf_coverage}</p>
                          <p className="text-[#A1A1AA] text-sm">{warranty.warranty_years} Years</p>
                        </div>
                      </div>

                      {/* Dates */}
                      <div className="grid grid-cols-2 gap-6 pt-4 border-t border-white/10">
                        <div>
                          <div className="flex items-center gap-2 mb-2">
                            <Calendar className="w-4 h-4 text-[#A1A1AA]" />
                            <h3 className="text-[#A1A1AA] text-xs uppercase tracking-widest">
                              Installed On
                            </h3>
                          </div>
                          <p className="text-white">{warranty.installation_date?.slice(0, 10)}</p>
                        </div>
                        <div>
                          <div className="flex items-center gap-2 mb-2">
                            <Calendar className="w-4 h-4 text-[#A1A1AA]" />
                            <h3 className="text-[#A1A1AA] text-xs uppercase tracking-widest">
                              Valid Until
                            </h3>
                          </div>
                          <p
                            className={
                              warranty.status === "expired"
                                ? "text-[#EF4444]"
                                : warranty.status === "expiring_soon"
                                ? "text-[#F59E0B]"
                                : "text-white"
                            }
                          >
                            {warranty.expiry_date?.slice(0, 10)}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* QR Code */}
                    <div className="md:col-span-4 flex flex-col items-center justify-center">
                      <div className="bg-white p-4">
                        <QRCodeSVG
                          value={`${window.location.origin}/verify/${warranty.warranty_code}`}
                          size={150}
                          level="H"
                        />
                      </div>
                      <p className="text-[#A1A1AA] text-xs mt-3 text-center">
                        Verification QR Code
                      </p>
                    </div>
                  </div>
                </CardContent>
              )}
            </Card>
          </motion.div>

          {/* Free Washes Card */}
          {warranty && freeWashesTotal > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 }}
              className="mt-6"
            >
              <Card
                data-testid="free-washes-card"
                className="bg-black/40 backdrop-blur-xl border-white/10 rounded-none overflow-hidden"
              >
                <CardContent className="p-8 space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-white/10 pb-4">
                    <div className="flex items-center gap-3">
                      <Droplets className="w-5 h-5 text-[#E53935]" />
                      <h3 className="font-['Chivo'] text-xl font-black text-white uppercase tracking-wider">
                        Free Washes
                      </h3>
                    </div>
                    <div className="text-sm text-[#A1A1AA]">
                      PPF Installed:{" "}
                      <span className="text-white font-medium">
                        {warranty.installation_date?.slice(0, 10) || "N/A"}
                      </span>
                    </div>
                  </div>

                  {/* Wash Counters */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="bg-[#0A0A0A]/80 border border-[#27272A] p-5 text-center">
                      <p className="text-[#A1A1AA] text-xs uppercase tracking-widest">
                        Total Washes
                      </p>
                      <p
                        data-testid="washes-total-count"
                        className="font-['Chivo'] text-4xl font-black text-white mt-2"
                      >
                        {freeWashesTotal}
                      </p>
                    </div>
                    <div className="bg-[#0A0A0A]/80 border border-[#27272A] p-5 text-center">
                      <p className="text-[#A1A1AA] text-xs uppercase tracking-widest">
                        Used Washes
                      </p>
                      <p
                        data-testid="washes-used-count"
                        className="font-['Chivo'] text-4xl font-black text-[#F59E0B] mt-2"
                      >
                        {washesUsed}
                      </p>
                    </div>
                    <div className="bg-[#0A0A0A]/80 border border-[#27272A] p-5 text-center">
                      <p className="text-[#A1A1AA] text-xs uppercase tracking-widest">
                        Remaining Washes
                      </p>
                      <p
                        data-testid="washes-remaining-count"
                        className={`font-['Chivo'] text-4xl font-black mt-2 ${
                          washesRemaining > 0 && !isWashValidityExpired
                            ? "text-[#10B981]"
                            : "text-[#EF4444]"
                        }`}
                      >
                        {washesRemaining}
                      </p>
                    </div>
                  </div>

                  {/* Validity & Staff Actions */}
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-t border-white/10 pt-4">
                    <div>
                      <p className="text-[#A1A1AA] text-xs uppercase tracking-widest mb-1">
                        Valid Till
                      </p>
                      <div className="flex items-center gap-3 flex-wrap">
                        <span
                          className={`text-base font-medium ${
                            isWashValidityExpired ? "text-[#EF4444]" : "text-white"
                          }`}
                        >
                          {washValidDateStr || "N/A"}
                        </span>
                        {isWashValidityExpired && (
                          <Badge
                            variant="outline"
                            className="bg-[#EF4444]/20 text-[#EF4444] border-[#EF4444]/30 rounded-none uppercase text-xs tracking-wider"
                          >
                            Wash validity expired
                          </Badge>
                        )}
                      </div>
                    </div>

                    {isStaffLoggedIn && (
                      <div className="flex flex-col items-start md:items-end gap-2">
                        <div className="flex items-center gap-3 flex-wrap">
                          {washesUsed > 0 && (
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  data-testid="undo-last-wash-btn"
                                  disabled={washUpdating}
                                  className="border-[#27272A] text-[#A1A1AA] hover:border-[#E53935] hover:text-white bg-transparent rounded-none"
                                >
                                  <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                                  Undo last wash
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent className="bg-[#0A0A0A] border-[#27272A] text-white rounded-none">
                                <AlertDialogHeader>
                                  <AlertDialogTitle className="font-['Chivo'] uppercase">
                                    Undo Last Wash?
                                  </AlertDialogTitle>
                                  <AlertDialogDescription className="text-[#A1A1AA]">
                                    Remove the most recent wash entry? Remaining washes will increase to{" "}
                                    {Math.min(freeWashesTotal, washesRemaining + 1)}.
                                  </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel className="bg-transparent border-[#27272A] text-white hover:bg-[#121212] rounded-none">
                                    Cancel
                                  </AlertDialogCancel>
                                  <AlertDialogAction
                                    data-testid="confirm-undo-wash-btn"
                                    onClick={handleUndoLastWash}
                                    className="bg-[#E53935] text-white hover:bg-[#FF6F00] rounded-none"
                                  >
                                    Undo Wash
                                  </AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          )}

                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button
                                type="button"
                                data-testid="mark-wash-done-btn"
                                disabled={Boolean(markWashDisabledReason) || washUpdating}
                                className="bg-[#E53935] text-white font-bold uppercase tracking-wider hover:bg-[#FF6F00] disabled:opacity-50 rounded-none h-11 px-5"
                              >
                                <Droplets className="w-4 h-4 mr-2" />
                                Mark Wash Done
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent className="bg-[#0A0A0A] border-[#27272A] text-white rounded-none">
                              <AlertDialogHeader>
                                <AlertDialogTitle className="font-['Chivo'] uppercase">
                                  Confirm Free Wash
                                </AlertDialogTitle>
                                <AlertDialogDescription className="text-[#A1A1AA]">
                                  Mark 1 wash as done? Remaining will become{" "}
                                  {Math.max(0, washesRemaining - 1)}.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel className="bg-transparent border-[#27272A] text-white hover:bg-[#121212] rounded-none">
                                  Cancel
                                </AlertDialogCancel>
                                <AlertDialogAction
                                  data-testid="confirm-mark-wash-btn"
                                  onClick={handleMarkWashDone}
                                  className="bg-[#E53935] text-white hover:bg-[#FF6F00] rounded-none"
                                >
                                  Confirm
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                        {markWashDisabledReason && (
                          <p className="text-xs text-[#EF4444]">
                            {markWashDisabledReason}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Wash History */}
                  <div className="border-t border-white/10 pt-4">
                    <h4 className="text-[#A1A1AA] text-xs uppercase tracking-widest mb-3">
                      Wash History
                    </h4>
                    {newestWashesFirst.length === 0 ? (
                      <p className="text-[#71717A] text-sm">No washes recorded yet.</p>
                    ) : (
                      <ul className="space-y-2" data-testid="wash-history-list">
                        {newestWashesFirst.map((wash, index) => (
                          <li
                            key={`${wash.date}-${index}`}
                            className="flex items-center justify-between bg-[#0A0A0A]/80 border border-[#27272A] px-4 py-2.5 text-sm"
                          >
                            <span className="text-[#A1A1AA]">
                              Wash #{newestWashesFirst.length - index}
                            </span>
                            <span className="text-white font-mono">
                              {new Date(wash.date).toLocaleDateString()}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          )}

          {/* Footer */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.6 }}
            className="text-center mt-8"
          >
            <p className="text-[#52525B] text-sm">
              This certificate is issued by{" "}
              <span className="text-[#E53935]">D-Fence</span>, a division of Wheelspa Private Limited
            </p>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
