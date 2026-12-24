import { useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { format } from "date-fns";
import { CalendarIcon, User, Car, Shield, ArrowLeft, ImagePlus, X } from "lucide-react";

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const SERVICE_TYPES = [
  "PPF (Paint Protection Film)",
  "Wrap",
  "Window Filming",
];

const VEHICLE_TYPES = [
  "Sedan",
  "SUV",
  "Hatchback",
  "Coupe",
  "Convertible",
  "Pickup Truck",
  "Van",
  "Scorpio",
  "Sports Car",
  "Luxury Car",
  "Electric Vehicle",
  "Motorcycle",
  "Other",
];

const VEHICLE_MAKES = [
  "Audi",
  "BMW",
  "Mercedes-Benz",
  "Porsche",
  "Lamborghini",
  "Ferrari",
  "Rolls-Royce",
  "Bentley",
  "Jaguar",
  "Land Rover",
  "Range Rover",
  "Volvo",
  "Lexus",
  "Toyota",
  "Honda",
  "Hyundai",
  "Kia",
  "Mahindra",
  "Tata",
  "Maruti Suzuki",
  "Ford",
  "Chevrolet",
  "Jeep",
  "Volkswagen",
  "Skoda",
  "MG",
  "Tesla",
  "BYD",
  "Other",
];

const PPF_THICKNESS = [
  "150 Micron",
  "160 Micron",
  "170 Micron",
  "180 Micron",
  "190 Micron",
  "200 Micron",
  "210 Micron",
  "220 Micron",
  "230 Micron",
  "240 Micron",
  "250 Micron",
];

const PPF_PRODUCTS = [
  "D-Fence",
  "XPEL Ultimate Plus",
  "XPEL Stealth",
  "3M Pro Series",
  "3M Scotchgard Pro",
  "SunTek Ultra",
  "SunTek PPF",
  "Llumar Valor",
  "Llumar PPF",
  "PremiumShield Elite",
  "Other",
];

const PPF_COVERAGE = [
  "Front Bumper",
  "Front Left Fender",
  "Front Right Fender",
  "Hood/Bonnet",
  "Rear Left Fender",
  "Rocker Panel Left",
  "Rocker Panel Right",
  "LH A-Pillar",
  "RH A-Pillar",
  "LH B-Pillar",
  "RH B-Pillar",
  "LH C-Pillar",
  "RH C-Pillar",
  "Roof Panel",
];

const MATERIALS = [
  "PCU",
  "Black",
  "Blue",
];

const WARRANTY_YEARS = [5, 7, 8, 10, 15];

const WASH_SCHEDULES = [
  { value: "weekly", label: "Weekly (one wash per week)" },
  { value: "flexible", label: "Anytime (flexible)" },
];

const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGES = 5;
const MAX_IMAGE_FILE_SIZE = 5 * 1024 * 1024;
const MAX_IMAGE_WIDTH = 1280;
const MAX_COMPRESSED_DATA_URL_LENGTH = 480 * 1024;

const compressImageToBase64 = (file) =>
  new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        let targetWidth = img.width;
        let targetHeight = img.height;

        if (targetWidth > MAX_IMAGE_WIDTH) {
          targetHeight = Math.round((img.height * MAX_IMAGE_WIDTH) / img.width);
          targetWidth = MAX_IMAGE_WIDTH;
        }

        const canvas = document.createElement("canvas");
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext("2d");

        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error("Canvas context unavailable"));
          return;
        }

        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, targetWidth, targetHeight);
        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

        const qualities = [0.82, 0.7, 0.55, 0.4, 0.3];
        let dataUrl = canvas.toDataURL("image/jpeg", qualities[0]);

        for (let i = 1; i < qualities.length; i++) {
          if (dataUrl.length <= MAX_COMPRESSED_DATA_URL_LENGTH) break;
          dataUrl = canvas.toDataURL("image/jpeg", qualities[i]);
        }

        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Failed to load image: ${file.name}`));
    };

    img.src = objectUrl;
  });

export default function CreateWarranty() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [processingImages, setProcessingImages] = useState(false);
  const [installDate, setInstallDate] = useState(new Date());
  const [formData, setFormData] = useState({
    customer_name: "",
    customer_email: "",
    customer_phone: "",
    service_type: "",
    vehicle_type: "",
    vehicle_make: "",
    vehicle_model: "",
    vehicle_year: "",
    vehicle_vin: "",
    vehicle_color: "",
    ppf_product: "",
    ppf_thickness: "",
    material: "",
    ppf_coverage: [],
    warranty_years: 5,
    free_washes_total: "",
    wash_valid_till: "",
    wash_schedule: "weekly",
    images: [],
  });

  const handleChange = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const allCoverageSelected = formData.ppf_coverage.length === PPF_COVERAGE.length;

  const handleSelectAllCoverage = (checked) => {
    handleChange("ppf_coverage", checked ? [...PPF_COVERAGE] : []);
  };

  const handleCoverageToggle = (coverage, checked) => {
    setFormData((prev) => ({
      ...prev,
      ppf_coverage: checked
        ? prev.ppf_coverage.includes(coverage)
          ? prev.ppf_coverage
          : [...prev.ppf_coverage, coverage]
        : prev.ppf_coverage.filter((item) => item !== coverage),
    }));
  };

  const handleImageUpload = async (e) => {
    const selectedFiles = Array.from(e.target.files || []);
    e.target.value = "";
    if (selectedFiles.length === 0) return;

    const remainingSlots = MAX_IMAGES - formData.images.length;
    if (remainingSlots <= 0) {
      toast.error(`Maximum ${MAX_IMAGES} images allowed`);
      return;
    }

    let filesToProcess = selectedFiles;
    if (selectedFiles.length > remainingSlots) {
      toast.error(`You can upload up to ${MAX_IMAGES} images total`);
      filesToProcess = selectedFiles.slice(0, remainingSlots);
    }

    const validFiles = filesToProcess.filter((file) => {
      if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
        toast.error(`${file.name}: Only JPEG, PNG, and WebP images are supported`);
        return false;
      }
      if (file.size > MAX_IMAGE_FILE_SIZE) {
        toast.error(`${file.name}: Image must be 5 MB or smaller`);
        return false;
      }
      return true;
    });

    if (validFiles.length === 0) return;

    setProcessingImages(true);
    try {
      const compressedImages = await Promise.all(
        validFiles.map((file) => compressImageToBase64(file))
      );
      setFormData((prev) => ({
        ...prev,
        images: [...prev.images, ...compressedImages].slice(0, MAX_IMAGES),
      }));
    } catch (error) {
      console.error("Image compression error:", error);
      toast.error("Failed to process one or more images");
    } finally {
      setProcessingImages(false);
    }
  };

  const handleRemoveImage = (indexToRemove) => {
    setFormData((prev) => ({
      ...prev,
      images: prev.images.filter((_, index) => index !== indexToRemove),
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    
    // Validate required select fields
    if (!formData.service_type) {
      toast.error("Please select a service type");
      setLoading(false);
      return;
    }
    if (!formData.vehicle_type) {
      toast.error("Please select vehicle type");
      setLoading(false);
      return;
    }
    if (!formData.vehicle_make) {
      toast.error("Please select vehicle make");
      setLoading(false);
      return;
    }
    if (!formData.ppf_product) {
      toast.error("Please select a product");
      setLoading(false);
      return;
    }
    if (!formData.ppf_thickness) {
      toast.error("Please select film thickness");
      setLoading(false);
      return;
    }
    if (!formData.material) {
      toast.error("Please select material");
      setLoading(false);
      return;
    }
    if (!formData.ppf_coverage || formData.ppf_coverage.length === 0) {
      toast.error("Please select at least one coverage area");
      setLoading(false);
      return;
    }
    if (!installDate) {
      toast.error("Please select installation date");
      setLoading(false);
      return;
    }
    if (formData.free_washes_total === "" || formData.free_washes_total === null) {
      toast.error("Please enter free washes count");
      setLoading(false);
      return;
    }
    const freeWashesTotal = Number(formData.free_washes_total);
    if (!Number.isInteger(freeWashesTotal) || freeWashesTotal < 0 || freeWashesTotal > 50) {
      toast.error("Free washes must be an integer between 0 and 50");
      setLoading(false);
      return;
    }
    if (!formData.wash_valid_till) {
      toast.error("Please select wash validity date");
      setLoading(false);
      return;
    }
    const installDay = new Date(
      installDate.getFullYear(),
      installDate.getMonth(),
      installDate.getDate()
    );
    const washDateObj = new Date(formData.wash_valid_till);
    const washDay = new Date(
      washDateObj.getFullYear(),
      washDateObj.getMonth(),
      washDateObj.getDate()
    );
    if (washDay <= installDay) {
      toast.error("Wash validity must be after installation date");
      setLoading(false);
      return;
    }
    
    setLoading(true);

    try {
      const response = await axios.post(`${API}/warranties`, {
        ...formData,
        free_washes_total: freeWashesTotal,
        wash_valid_till: formData.wash_valid_till,
        installation_date: installDate.toISOString(),
      });
      toast.success("Warranty created successfully!");
      navigate(`/warranties/${response.data.id}`);
    } catch (error) {
      console.error("Error creating warranty:", error);
      const errorMessage = error.response?.data?.detail || error.message || "Failed to create warranty";
      toast.error(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050505]">
      <Navbar />

      <main className="p-6 md:p-12 max-w-4xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <button
            onClick={() => navigate(-1)}
            className="flex items-center gap-2 text-[#A1A1AA] hover:text-[#E53935] transition-colors mb-4"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="text-sm">Back</span>
          </button>
          <h1 className="font-['Chivo'] text-3xl md:text-4xl font-black text-white uppercase tracking-tight">
            Create Warranty
          </h1>
          <p className="text-[#A1A1AA] mt-2 font-['Manrope']">
            Register a new PPF warranty certificate
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-8">
          {/* Service Type */}
          <div className="bg-[#0A0A0A] border border-[#27272A] p-6 md:p-8">
            <div className="flex items-center gap-3 mb-6">
              <Shield className="w-5 h-5 text-[#E53935]" />
              <h2 className="font-['Chivo'] text-lg font-bold text-white uppercase tracking-wider">
                Service Type
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {SERVICE_TYPES.map((service) => (
                <button
                  key={service}
                  type="button"
                  onClick={() => handleChange("service_type", service)}
                  className={`p-4 border text-left transition-all duration-200 ${
                    formData.service_type === service
                      ? "border-[#E53935] bg-[#E53935]/10 text-white"
                      : "border-[#27272A] bg-[#121212] text-[#A1A1AA] hover:border-[#E53935]/50"
                  }`}
                >
                  <p className="font-bold uppercase text-sm tracking-wider">{service}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Customer Details */}
          <div className="bg-[#0A0A0A] border border-[#27272A] p-6 md:p-8">
            <div className="flex items-center gap-3 mb-6">
              <User className="w-5 h-5 text-[#E53935]" />
              <h2 className="font-['Chivo'] text-lg font-bold text-white uppercase tracking-wider">
                Customer Details
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Full Name *
                </Label>
                <Input
                  data-testid="customer-name-input"
                  value={formData.customer_name}
                  onChange={(e) => handleChange("customer_name", e.target.value)}
                  className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  placeholder="John Doe"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Email Address *
                </Label>
                <Input
                  data-testid="customer-email-input"
                  type="email"
                  value={formData.customer_email}
                  onChange={(e) => handleChange("customer_email", e.target.value)}
                  className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  placeholder="john@example.com"
                  required
                />
              </div>

              <div className="space-y-2 md:col-span-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Phone Number *
                </Label>
                <Input
                  data-testid="customer-phone-input"
                  value={formData.customer_phone}
                  onChange={(e) => handleChange("customer_phone", e.target.value)}
                  className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  placeholder="+91 98765 43210"
                  required
                />
              </div>
            </div>
          </div>

          {/* Vehicle Details */}
          <div className="bg-[#0A0A0A] border border-[#27272A] p-6 md:p-8">
            <div className="flex items-center gap-3 mb-6">
              <Car className="w-5 h-5 text-[#B8860B]" />
              <h2 className="font-['Chivo'] text-lg font-bold text-white uppercase tracking-wider">
                Vehicle Details
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Vehicle Type *
                </Label>
                <Select
                  value={formData.vehicle_type}
                  onValueChange={(value) => handleChange("vehicle_type", value)}
                >
                  <SelectTrigger 
                    data-testid="vehicle-type-select"
                    className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  >
                    <SelectValue placeholder="Select vehicle type" />
                  </SelectTrigger>
                  <SelectContent className="bg-[#0A0A0A] border-[#27272A] max-h-[300px]">
                    {VEHICLE_TYPES.map((type) => (
                      <SelectItem
                        key={type}
                        value={type}
                        className="text-white hover:bg-[#121212] focus:bg-[#121212]"
                      >
                        {type}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Vehicle Make *
                </Label>
                <Select
                  value={formData.vehicle_make}
                  onValueChange={(value) => handleChange("vehicle_make", value)}
                >
                  <SelectTrigger 
                    data-testid="vehicle-make-select"
                    className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  >
                    <SelectValue placeholder="Select vehicle make" />
                  </SelectTrigger>
                  <SelectContent className="bg-[#0A0A0A] border-[#27272A] max-h-[300px]">
                    {VEHICLE_MAKES.map((make) => (
                      <SelectItem
                        key={make}
                        value={make}
                        className="text-white hover:bg-[#121212] focus:bg-[#121212]"
                      >
                        {make}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Model *
                </Label>
                <Input
                  data-testid="vehicle-model-input"
                  value={formData.vehicle_model}
                  onChange={(e) => handleChange("vehicle_model", e.target.value)}
                  className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  placeholder="e.g. M3, C-Class, Q7"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Year *
                </Label>
                <Input
                  data-testid="vehicle-year-input"
                  value={formData.vehicle_year}
                  onChange={(e) => handleChange("vehicle_year", e.target.value)}
                  className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  placeholder="2024"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Color
                </Label>
                <Input
                  data-testid="vehicle-color-input"
                  value={formData.vehicle_color}
                  onChange={(e) => handleChange("vehicle_color", e.target.value)}
                  className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  placeholder="Alpine White"
                />
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  VIN (Optional)
                </Label>
                <Input
                  data-testid="vehicle-vin-input"
                  value={formData.vehicle_vin}
                  onChange={(e) => handleChange("vehicle_vin", e.target.value)}
                  className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  placeholder="WBS8M9C51N5K12345"
                />
              </div>
            </div>
          </div>

          {/* Protection Details */}
          <div className="bg-[#0A0A0A] border border-[#27272A] p-6 md:p-8">
            <div className="flex items-center gap-3 mb-6">
              <Shield className="w-5 h-5 text-[#10B981]" />
              <h2 className="font-['Chivo'] text-lg font-bold text-white uppercase tracking-wider">
                Protection Details
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Product Brand *
                </Label>
                <Select
                  value={formData.ppf_product}
                  onValueChange={(value) => handleChange("ppf_product", value)}
                >
                  <SelectTrigger 
                    data-testid="ppf-product-select"
                    className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  >
                    <SelectValue placeholder="Select product brand" />
                  </SelectTrigger>
                  <SelectContent className="bg-[#0A0A0A] border-[#27272A] max-h-[300px]">
                    {PPF_PRODUCTS.map((product) => (
                      <SelectItem
                        key={product}
                        value={product}
                        className="text-white hover:bg-[#121212] focus:bg-[#121212]"
                      >
                        {product}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Film Thickness *
                </Label>
                <Select
                  value={formData.ppf_thickness}
                  onValueChange={(value) => handleChange("ppf_thickness", value)}
                >
                  <SelectTrigger 
                    data-testid="ppf-thickness-select"
                    className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  >
                    <SelectValue placeholder="Select thickness" />
                  </SelectTrigger>
                  <SelectContent className="bg-[#0A0A0A] border-[#27272A] max-h-[300px]">
                    {PPF_THICKNESS.map((thickness) => (
                      <SelectItem
                        key={thickness}
                        value={thickness}
                        className="text-white hover:bg-[#121212] focus:bg-[#121212]"
                      >
                        {thickness}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Material *
                </Label>
                <Select
                  value={formData.material}
                  onValueChange={(value) => handleChange("material", value)}
                >
                  <SelectTrigger 
                    data-testid="material-select"
                    className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  >
                    <SelectValue placeholder="Select material" />
                  </SelectTrigger>
                  <SelectContent className="bg-[#0A0A0A] border-[#27272A]">
                    {MATERIALS.map((material) => (
                      <SelectItem
                        key={material}
                        value={material}
                        className="text-white hover:bg-[#121212] focus:bg-[#121212]"
                      >
                        {material}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-3 md:col-span-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Coverage *
                </Label>
                <div
                  data-testid="ppf-coverage-group"
                  className="bg-[#121212] border border-[#27272A] p-4 space-y-4"
                >
                  <div className="flex items-center justify-between pb-3 border-b border-[#27272A]">
                    <label
                      htmlFor="coverage-select-all"
                      className="flex items-center gap-3 cursor-pointer text-white text-sm font-medium uppercase tracking-wider"
                    >
                      <Checkbox
                        id="coverage-select-all"
                        data-testid="ppf-coverage-select-all"
                        checked={allCoverageSelected}
                        onCheckedChange={(checked) => handleSelectAllCoverage(Boolean(checked))}
                        className="border-[#52525B] rounded-none data-[state=checked]:bg-[#E53935] data-[state=checked]:border-[#E53935] data-[state=checked]:text-white"
                      />
                      <span>Select All</span>
                    </label>
                    <span className="text-xs text-[#A1A1AA]">
                      {formData.ppf_coverage.length} / {PPF_COVERAGE.length} selected
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    {PPF_COVERAGE.map((coverage) => {
                      const isChecked = formData.ppf_coverage.includes(coverage);
                      const checkboxId = `coverage-${coverage.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
                      return (
                        <label
                          key={coverage}
                          htmlFor={checkboxId}
                          className={`flex items-center gap-3 p-3 border cursor-pointer transition-all duration-200 ${
                            isChecked
                              ? "border-[#E53935] bg-[#E53935]/10 text-white"
                              : "border-[#27272A] bg-[#0A0A0A] text-[#A1A1AA] hover:border-[#E53935]/50"
                          }`}
                        >
                          <Checkbox
                            id={checkboxId}
                            data-testid={checkboxId}
                            checked={isChecked}
                            onCheckedChange={(checked) =>
                              handleCoverageToggle(coverage, Boolean(checked))
                            }
                            className="border-[#52525B] rounded-none data-[state=checked]:bg-[#E53935] data-[state=checked]:border-[#E53935] data-[state=checked]:text-white"
                          />
                          <span className="text-sm">{coverage}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Installation Date *
                </Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      data-testid="installation-date-btn"
                      variant="outline"
                      className="w-full h-12 bg-[#121212] border-[#27272A] text-white rounded-none justify-start text-left font-normal hover:bg-[#121212] hover:border-[#E53935]"
                    >
                      <CalendarIcon className="mr-2 h-4 w-4 text-[#A1A1AA]" />
                      {installDate ? format(installDate, "PPP") : "Pick a date"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0 bg-[#0A0A0A] border-[#27272A]" align="start">
                    <Calendar
                      mode="single"
                      selected={installDate}
                      onSelect={setInstallDate}
                      initialFocus
                      className="bg-[#0A0A0A] text-white"
                    />
                  </PopoverContent>
                </Popover>
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Warranty Period *
                </Label>
                <Select
                  value={String(formData.warranty_years)}
                  onValueChange={(value) => handleChange("warranty_years", parseInt(value))}
                >
                  <SelectTrigger 
                    data-testid="warranty-years-select"
                    className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  >
                    <SelectValue placeholder="Select period" />
                  </SelectTrigger>
                  <SelectContent className="bg-[#0A0A0A] border-[#27272A]">
                    {WARRANTY_YEARS.map((year) => (
                      <SelectItem
                        key={year}
                        value={String(year)}
                        className="text-white hover:bg-[#121212] focus:bg-[#121212]"
                      >
                        {year} Years
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Free Washes *
                </Label>
                <Input
                  data-testid="free-washes-input"
                  type="number"
                  min={0}
                  max={50}
                  step={1}
                  value={formData.free_washes_total}
                  onChange={(e) => handleChange("free_washes_total", e.target.value)}
                  className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  placeholder="0 - 50"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Washes Valid Till *
                </Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      data-testid="wash-valid-till-btn"
                      variant="outline"
                      className="w-full h-12 bg-[#121212] border-[#27272A] text-white rounded-none justify-start text-left font-normal hover:bg-[#121212] hover:border-[#E53935]"
                    >
                      <CalendarIcon className="mr-2 h-4 w-4 text-[#A1A1AA]" />
                      {formData.wash_valid_till
                        ? format(new Date(formData.wash_valid_till), "PPP")
                        : "Pick a date"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0 bg-[#0A0A0A] border-[#27272A]" align="start">
                    <Calendar
                      mode="single"
                      selected={
                        formData.wash_valid_till
                          ? new Date(formData.wash_valid_till)
                          : undefined
                      }
                      onSelect={(date) =>
                        handleChange("wash_valid_till", date ? date.toISOString() : "")
                      }
                      initialFocus
                      className="bg-[#0A0A0A] text-white"
                    />
                  </PopoverContent>
                </Popover>
              </div>

              <div className="space-y-2">
                <Label className="text-[#A1A1AA] uppercase text-xs tracking-widest">
                  Wash Schedule *
                </Label>
                <Select
                  value={formData.wash_schedule}
                  onValueChange={(value) => handleChange("wash_schedule", value)}
                >
                  <SelectTrigger
                    data-testid="wash-schedule-select"
                    className="bg-[#121212] border-[#27272A] text-white h-12 rounded-none focus:border-[#E53935] focus:ring-1 focus:ring-[#E53935]"
                  >
                    <SelectValue placeholder="Select wash schedule" />
                  </SelectTrigger>
                  <SelectContent className="bg-[#0A0A0A] border-[#27272A]">
                    {WASH_SCHEDULES.map((schedule) => (
                      <SelectItem
                        key={schedule.value}
                        value={schedule.value}
                        className="text-white hover:bg-[#121212] focus:bg-[#121212]"
                      >
                        {schedule.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* Vehicle Photos */}
          <div className="bg-[#0A0A0A] border border-[#27272A] p-6 md:p-8">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <ImagePlus className="w-5 h-5 text-[#E53935]" />
                <div>
                  <h2 className="font-['Chivo'] text-lg font-bold text-white uppercase tracking-wider">
                    Vehicle Photos
                  </h2>
                  <p className="text-xs text-[#A1A1AA] mt-0.5">
                    Optional — JPEG, PNG, or WebP (max 5 images, up to 5 MB each)
                  </p>
                </div>
              </div>
              <span className="text-xs text-[#A1A1AA]">
                {formData.images.length} / {MAX_IMAGES}
              </span>
            </div>

            <div className="space-y-4">
              <label
                htmlFor="vehicle-photos-input"
                className={`flex flex-col items-center justify-center border border-dashed p-6 transition-colors ${
                  formData.images.length >= MAX_IMAGES || processingImages
                    ? "border-[#27272A] bg-[#121212]/50 text-[#52525B] cursor-not-allowed"
                    : "border-[#27272A] bg-[#121212] text-[#A1A1AA] hover:border-[#E53935] hover:text-white cursor-pointer"
                }`}
              >
                <ImagePlus className="w-6 h-6 mb-2 text-[#E53935]" />
                <span className="text-sm font-medium">
                  {processingImages
                    ? "Compressing photos..."
                    : formData.images.length >= MAX_IMAGES
                    ? "Maximum 5 photos reached"
                    : "Click to select vehicle photos"}
                </span>
                <input
                  id="vehicle-photos-input"
                  data-testid="vehicle-photos-input"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  disabled={formData.images.length >= MAX_IMAGES || processingImages}
                  onChange={handleImageUpload}
                  className="hidden"
                />
              </label>

              {formData.images.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
                  {formData.images.map((imgSrc, index) => (
                    <div
                      key={index}
                      className="relative group bg-[#121212] border border-[#27272A] aspect-square overflow-hidden"
                    >
                      <img
                        src={imgSrc}
                        alt={`Vehicle preview ${index + 1}`}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        data-testid={`remove-image-btn-${index}`}
                        onClick={() => handleRemoveImage(index)}
                        aria-label={`Remove photo ${index + 1}`}
                        className="absolute top-1.5 right-1.5 w-6 h-6 bg-[#050505]/85 border border-[#27272A] text-white hover:bg-[#E53935] hover:border-[#E53935] flex items-center justify-center transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Submit Button */}
          <div className="flex justify-end gap-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate(-1)}
              className="h-12 px-8 border-[#27272A] text-white hover:border-[#E53935] hover:text-[#E53935] bg-transparent rounded-none"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              data-testid="create-warranty-submit-btn"
              disabled={loading || processingImages}
              className="h-12 px-8 bg-[#E53935] text-white font-bold uppercase tracking-wider hover:bg-[#FF6F00] transition-all duration-300 rounded-none"
            >
              {loading ? "Creating..." : processingImages ? "Processing..." : "Create Warranty"}
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}
