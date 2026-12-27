import React, { useEffect, useState } from 'react';
import { View, ScrollView, Pressable, KeyboardAvoidingView, Platform, ActivityIndicator } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { theme, STATUS_OPTIONS, STATUS_COLORS, themed, useThemeMode } from '@/src/theme';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { api } from '@/src/api/client';
import { peek } from '@/src/api/cache';
import { thumb } from '@/src/utils/thumb';
import { SkeletonRows } from '@/src/components/ui';
import { notify, confirmAction } from '@/src/utils/alert';
import { currencySymbol, money, useSession } from '@/src/session';
import { pickAndUploadImage } from '@/src/utils/pickAndUploadImage';

type Props = { mode: 'new' | 'edit' };

type TypeField = { key: string; label: string; kind: 'select' | 'text' | 'number'; options?: string[] };
type Catalogue = Record<string, { name: string; variants: TypeField[]; specs: TypeField[] }>;

export function ProductForm({ mode }: Props) {
  useThemeMode();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const shop = useSession()?.shop;
  const symbol = currencySymbol().trim();
  const [title, setTitle] = useState('');
  const [stock, setStock] = useState('');
  const [loadedStock, setLoadedStock] = useState('');
  const [compareAt, setCompareAt] = useState('');
  const [options, setOptions] = useState<{ name: string; values: string }[]>([]);
  const [gstRate, setGstRate] = useState('');
  const [hsn, setHsn] = useState('');
  const [desc, setDesc] = useState('');
  const [price, setPrice] = useState('');
  const [moq, setMoq] = useState('1');
  const [status, setStatus] = useState('Available');
  const [images, setImages] = useState<string[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(true);

  const [enabledTypes, setEnabledTypes] = useState<string[]>(['default']);
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [productType, setProductType] = useState('default');
  const [attributes, setAttributes] = useState<Record<string, string>>({});

  // Jewellery keeps its own dedicated fields (pre-dates the generic
  // category system, and has its own price computation) -- everything else
  // goes through the generic `attributes` map built from the catalogue.
  const [metalType, setMetalType] = useState<'gold' | 'silver'>('gold');
  const [grossWeight, setGrossWeight] = useState('');
  const [netWeight, setNetWeight] = useState('');
  const [makingCharges, setMakingCharges] = useState('');
  const [stoneCharges, setStoneCharges] = useState('');
  const [metalRates, setMetalRates] = useState<{ gold_per_gram: number; silver_per_gram: number } | null>(null);

  useEffect(() => {
    (async () => {
      // Groups, settings and categories rarely change, so the ones already loaded
      // open the form at once. The product itself always comes fresh.
      const have = (path: string) => peek(path) || api(path);
      const [g, me, cat, p]: any = await Promise.all([
        have('/groups'), have('/me'), have('/product-types'), mode === 'edit' && id ? api(`/products/${id}`) : null,
      ]);
      api('/me').then((m: any) => { setMetalRates(m.metal_rates); setEnabledTypes(m.enabled_product_types || ['default']); }).catch(() => {});
      setGroups(g);
      setMetalRates(me.metal_rates);
      const enabled: string[] = me.enabled_product_types || ['default'];
      setEnabledTypes(enabled);
      setCatalogue(cat);
      if (mode !== 'edit') {
        const nonDefault = enabled.filter(t => t !== 'default');
        setProductType(nonDefault.length === 1 ? nonDefault[0] : 'default');
      }
      if (mode === 'edit' && id) {
        try {
          setTitle(p.title); setDesc(p.description || ''); setPrice(String(p.price));
          setMoq(String(p.min_quantity)); setStatus(p.status);
          setImages(p.image_urls || []); setGroupId(p.group_id || null);
          const count = p.stock_qty == null ? '' : String(p.stock_qty);
          setStock(count); setLoadedStock(count);
          setCompareAt(p.compare_at_price ? String(p.compare_at_price) : '');
          setOptions((p.options || []).map((o: any) => ({ name: o.name, values: o.values.join(', ') })));
          setGstRate(p.gst_rate == null ? '' : String(p.gst_rate)); setHsn(p.hsn_code || '');
          setProductType(p.product_type || 'default');
          setMetalType(p.metal_type || 'gold');
          setGrossWeight(p.gross_weight != null ? String(p.gross_weight) : '');
          setNetWeight(p.net_weight != null ? String(p.net_weight) : '');
          setMakingCharges(p.making_charges != null ? String(p.making_charges) : '');
          setStoneCharges(p.stone_charges != null ? String(p.stone_charges) : '');
          setAttributes(
            Object.fromEntries(Object.entries(p.attributes || {}).map(([k, v]) => [k, String(v)]))
          );
        } finally { setLoading(false); }
      } else {
        setLoading(false);
      }
    })();
  }, [id, mode]);

  const isJewellery = productType === 'jewellery';
  const currentRate = metalRates ? (metalType === 'gold' ? metalRates.gold_per_gram : metalRates.silver_per_gram) : 0;
  const computedPrice = isJewellery
    ? (parseFloat(netWeight) || 0) * currentRate + (parseFloat(makingCharges) || 0) + (parseFloat(stoneCharges) || 0)
    : null;
  const typeFields: TypeField[] = catalogue?.[productType] ? [...catalogue[productType].variants, ...catalogue[productType].specs] : [];
  const setAttr = (key: string, value: string) => setAttributes(curr => ({ ...curr, [key]: value }));

  const pickImage = async () => {
    if (images.length >= 5) { notify('Limit', 'Up to 5 images allowed'); return; }
    try {
      setUploading(true);
      const url = await pickAndUploadImage();
      if (url) setImages(curr => [...curr, url]);
    } catch (e: any) {
      notify('Upload failed', e.message);
    } finally { setUploading(false); }
  };

  const save = async () => {
    const m = parseInt(moq, 10);
    if (!title.trim() || isNaN(m) || m < 1) {
      notify('Missing info', 'Please fill title and a valid MOQ');
      return;
    }
    if (stock.trim() && !/^\d+$/.test(stock.trim())) { notify('Check the stock', 'Use a whole number, such as 12'); return; }
    if ([compareAt, gstRate].some(v => v.trim() && !(Number(v) >= 0))) { notify('Check the amounts', 'Use numbers only, such as 50'); return; }
    let body: any = {
      title: title.trim(), description: desc, min_quantity: m, status, group_id: groupId,
      image_urls: images, product_type: productType, attributes,
      compare_at_price: compareAt.trim() ? Number(compareAt) : null,
      options: options.map(o => ({ name: o.name, values: o.values.split(',') })),
      gst_rate: gstRate.trim() ? Number(gstRate) : null, hsn_code: hsn.trim() || null,
    };
    // Only when changed: an order accepted while this form is open has already lowered it.
    if (mode === 'new' || stock.trim() !== loadedStock) body.stock_qty = stock.trim() ? Number(stock) : null;
    if (isJewellery) {
      const net = parseFloat(netWeight);
      if (isNaN(net) || net <= 0) { notify('Missing info', 'Enter a valid net weight for this jewellery item'); return; }
      body = {
        ...body,
        price: computedPrice, // ignored server-side for jewellery, but keep the request shape consistent
        metal_type: metalType,
        gross_weight: parseFloat(grossWeight) || null,
        net_weight: net,
        making_charges: parseFloat(makingCharges) || 0,
        stone_charges: parseFloat(stoneCharges) || 0,
      };
    } else {
      const p = parseFloat(price);
      if (isNaN(p) || p < 0) { notify('Missing info', 'Please enter a valid price'); return; }
      body.price = p;
    }
    try {
      setSaving(true);
      if (mode === 'edit' && id) await api(`/products/${id}`, { method: 'PUT', body });
      else await api('/products', { method: 'POST', body });
      router.back();
    } catch (e: any) {
      notify('Save failed', e.message);
    } finally { setSaving(false); }
  };

  const remove = () => {
    if (!id) return;
    confirmAction('Delete product?', 'This cannot be undone.', {
      text: 'Delete',
      style: 'destructive',
      onPress: async () => { await api(`/products/${id}`, { method: 'DELETE' }); router.back(); },
    });
  };

  if (loading) return <SafeAreaView style={styles.safe}><View style={{ padding: 20 }}><SkeletonRows count={5} /></View></SafeAreaView>;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <View style={styles.header}>
          <Pressable testID="form-back" onPress={() => router.back()}><Ionicons name="chevron-back" size={26} color={theme.color.onSurface} /></Pressable>
          <Text style={styles.headerTitle}>{mode === 'new' ? 'New product' : 'Edit product'}</Text>
          {mode === 'edit' ? <Pressable testID="form-delete" onPress={remove}><Ionicons name="trash-outline" size={22} color={theme.color.error} /></Pressable> : <View style={{ width: 22 }} />}
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
          <Text style={styles.label}>Images (up to 5)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingVertical: 4 }}>
            <Pressable testID="add-image-btn" onPress={pickImage} style={[styles.imgTile, { backgroundColor: theme.color.brandTertiary, alignItems: 'center', justifyContent: 'center' }]}>
              {uploading ? <ActivityIndicator color={theme.color.brand} /> : <><Ionicons name="add" size={26} color={theme.color.brand} /><Text style={{ color: theme.color.brand, fontSize: 11, fontWeight: '600' }}>Add</Text></>}
            </Pressable>
            {images.map((uri, i) => (
              <View key={i} style={styles.imgTile}>
                <Image source={{ uri: thumb(uri, 400) }} style={{ width: '100%', height: '100%', borderRadius: 12 }} contentFit="cover" />
                <Pressable testID={`remove-image-${i}`} onPress={() => setImages(s => s.filter((_, j) => j !== i))} style={styles.imgRemove}>
                  <Ionicons name="close" size={14} color="#fff" />
                </Pressable>
              </View>
            ))}
          </ScrollView>

          <View style={{ height: 18 }} />
          <FormField testID="form-title" label="Title" value={title} onChangeText={setTitle} placeholder="Wooden tractor" />
          <FormField testID="form-desc" label="Description" value={desc} onChangeText={setDesc} placeholder="Hand-crafted, eco-paint" multiline numberOfLines={3} style={{ height: 90, paddingTop: 12 }} />

          {enabledTypes.length > 1 && (
            <>
              <Text style={styles.label}>Product type</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
                {enabledTypes.map(t => (
                  <Pressable key={t} testID={`product-type-${t}`} onPress={() => setProductType(t)} style={[styles.statusChip, { backgroundColor: productType === t ? theme.color.brand : theme.color.surfaceSecondary, borderColor: productType === t ? theme.color.brand : theme.color.border }]}>
                    <Text style={{ color: productType === t ? theme.color.onBrand : theme.color.onSurface, fontSize: 12, fontWeight: '600' }}>{catalogue?.[t]?.name || t}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}

          {isJewellery ? (
            <>
              <Text style={styles.label}>Metal</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
                {(['gold', 'silver'] as const).map(m => (
                  <Pressable key={m} testID={`metal-type-${m}`} onPress={() => setMetalType(m)} style={[styles.statusChip, { backgroundColor: metalType === m ? theme.color.brand : theme.color.surfaceSecondary, borderColor: metalType === m ? theme.color.brand : theme.color.border }]}>
                    <Text style={{ color: metalType === m ? theme.color.onBrand : theme.color.onSurface, fontSize: 12, fontWeight: '600', textTransform: 'capitalize' }}>{m}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ flex: 1 }}><FormField testID="form-gross-weight" label="Gross weight (g)" value={grossWeight} onChangeText={setGrossWeight} keyboardType="numeric" placeholder="5.5" /></View>
                <View style={{ flex: 1 }}><FormField testID="form-net-weight" label="Net weight (g)" value={netWeight} onChangeText={setNetWeight} keyboardType="numeric" placeholder="5.0" /></View>
              </View>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ flex: 1 }}><FormField testID="form-making-charges" label={`Making charges (${symbol})`} value={makingCharges} onChangeText={setMakingCharges} keyboardType="numeric" placeholder="500" /></View>
                <View style={{ flex: 1 }}><FormField testID="form-stone-charges" label={`Stone charges (${symbol})`} value={stoneCharges} onChangeText={setStoneCharges} keyboardType="numeric" placeholder="0" /></View>
              </View>
              <View style={styles.computedPriceBox}>
                <Text style={styles.label}>Price (today&apos;s rate: {money(currentRate)}/g)</Text>
                <Text style={styles.computedPriceValue}>{money(computedPrice || 0)}</Text>
                <Text style={styles.helper}>Recalculated automatically from Metal Rates every time this product is shown -- never edit it directly.</Text>
              </View>
              <View style={{ flexDirection: 'row' }}>
                <View style={{ flex: 1 }}><FormField testID="form-moq" label="Min Quantity" value={moq} onChangeText={setMoq} keyboardType="numeric" placeholder="1" /></View>
              </View>
            </>
          ) : (
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}><FormField testID="form-price" label={`Price (${symbol})`} value={price} onChangeText={setPrice} keyboardType="numeric" placeholder="250" /></View>
              <View style={{ flex: 1 }}><FormField testID="form-moq" label="Min Quantity" value={moq} onChangeText={setMoq} keyboardType="numeric" placeholder="1" /></View>
            </View>
          )}

          {/* Generic category fields -- jewellery's own variants (purity, metal
              color, ring size) render here too, in addition to its dedicated
              weight/charges fields above; everything else (clothing, footwear,
              ...) is entirely defined by this loop. */}
          {typeFields.map(field => (
            <View key={field.key} style={{ marginBottom: field.kind === 'select' ? 14 : 0 }}>
              {field.kind === 'select' ? (
                <>
                  <Text style={styles.label}>{field.label}</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 }}>
                    {(field.options || []).map(opt => {
                      const active = attributes[field.key] === opt;
                      return (
                        <Pressable
                          key={opt}
                          testID={`attr-${field.key}-${opt}`}
                          onPress={() => setAttr(field.key, opt)}
                          style={[styles.statusChip, { backgroundColor: active ? theme.color.brand : theme.color.surfaceSecondary, borderColor: active ? theme.color.brand : theme.color.border }]}
                        >
                          <Text style={{ color: active ? theme.color.onBrand : theme.color.onSurface, fontSize: 12, fontWeight: '600' }}>{opt}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : (
                <FormField
                  testID={`attr-${field.key}`}
                  label={field.label}
                  value={attributes[field.key] || ''}
                  onChangeText={(v) => setAttr(field.key, v)}
                  keyboardType={field.kind === 'number' ? 'numeric' : 'default'}
                />
              )}
            </View>
          ))}
          {typeFields.length > 0 ? <View style={{ height: 14 }} /> : null}

          <FormField testID="form-compare-at" label={`Regular price (${symbol}, optional)`} value={compareAt} onChangeText={setCompareAt} keyboardType="decimal-pad" placeholder="Shown crossed out next to the price above" />

          <Text style={styles.label}>What the buyer chooses</Text>
          {options.map((o, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
              <View style={{ width: 100 }}><FormField testID={`option-name-${i}`} placeholder="Size" value={o.name} onChangeText={name => setOptions(cur => cur.map((x, j) => (j === i ? { ...x, name } : x)))} /></View>
              <View style={{ flex: 1 }}><FormField testID={`option-values-${i}`} placeholder="S, M, L" value={o.values} onChangeText={values => setOptions(cur => cur.map((x, j) => (j === i ? { ...x, values } : x)))} /></View>
              <Pressable accessibilityLabel="Remove" testID={`option-remove-${i}`} style={{ height: 50, justifyContent: 'center' }} onPress={() => setOptions(cur => cur.filter((_, j) => j !== i))}><Ionicons name="close" size={22} color={theme.color.onSurfaceMuted} /></Pressable>
            </View>
          ))}
          {options.length < 3 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {['Size', 'Color', 'Other'].filter(n => n === 'Other' || !options.some(o => o.name === n)).map(name => (
                <Pressable key={name} testID={`option-add-${name}`} onPress={() => setOptions(cur => [...cur, { name: name === 'Other' ? '' : name, values: '' }])} style={[styles.statusChip, { backgroundColor: theme.color.surfaceSecondary, borderColor: theme.color.border }]}>
                  <Text style={{ fontSize: 12, fontWeight: '600' }}>{`+ ${name}`}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <Text style={[styles.helper, { marginBottom: 18 }]}>Separate the values with commas. The price is the same for every choice.</Text>

          <FormField testID="form-stock" label="Stock quantity (leave empty to not count)" value={stock} onChangeText={setStock} keyboardType="number-pad" placeholder="Not counted" />
          <Text style={[styles.helper, { marginTop: -8, marginBottom: 18 }]}>Goes down when you accept an order and back up if you cancel it. Counted for the whole product, not for each size or color.</Text>

          {shop?.gstin ? (
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}><FormField testID="form-gst" label="GST rate (%)" value={gstRate} onChangeText={setGstRate} keyboardType="decimal-pad" placeholder={shop.default_gst_rate == null ? '18' : String(shop.default_gst_rate)} /></View>
              <View style={{ flex: 1 }}><FormField testID="form-hsn" label="HSN code" value={hsn} onChangeText={setHsn} keyboardType="number-pad" maxLength={12} /></View>
            </View>
          ) : null}

          <Text style={styles.label}>Stock status</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
            {STATUS_OPTIONS.map(s => {
              const active = status === s;
              const col = STATUS_COLORS[s];
              return (
                <Pressable key={s} testID={`status-${s}`} onPress={() => setStatus(s)} style={[styles.statusChip, { backgroundColor: active ? col.bg : theme.color.surfaceSecondary, borderColor: active ? col.fg : theme.color.border }]}>
                  <Text style={{ color: active ? col.fg : theme.color.onSurface, fontSize: 12, fontWeight: '600' }}>{s}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>Group</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 20 }}>
            <Pressable testID="group-pick-none" onPress={() => setGroupId(null)} style={[styles.statusChip, { backgroundColor: groupId === null ? theme.color.brand : theme.color.surfaceSecondary, borderColor: groupId === null ? theme.color.brand : theme.color.border }]}>
              <Text style={{ color: groupId === null ? theme.color.onBrand : theme.color.onSurface, fontSize: 12, fontWeight: '600' }}>None</Text>
            </Pressable>
            {groups.map(g => {
              const active = groupId === g.id;
              return (
                <Pressable key={g.id} testID={`group-pick-${g.name}`} onPress={() => setGroupId(g.id)} style={[styles.statusChip, { backgroundColor: active ? theme.color.brand : theme.color.surfaceSecondary, borderColor: active ? theme.color.brand : theme.color.border }]}>
                  <Text raw style={{ color: active ? theme.color.onBrand : theme.color.onSurface, fontSize: 12, fontWeight: '600' }}>{g.name}</Text>
                </Pressable>
              );
            })}
          </View>

          <PrimaryButton testID="form-save-btn" title={mode === 'new' ? 'Add product' : 'Save changes'} onPress={save} loading={saving} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  headerTitle: { fontSize: 17, fontWeight: '700' },
  label: { fontSize: 12, color: theme.color.onSurfaceMuted, fontWeight: '600', marginBottom: 8 },
  imgTile: { width: 96, height: 96, borderRadius: 12, position: 'relative' },
  imgRemove: { position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  statusChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  computedPriceBox: { backgroundColor: theme.color.brandTertiary, borderRadius: 14, padding: 14, marginBottom: 18 },
  computedPriceValue: { fontSize: 24, fontWeight: '700', color: theme.color.brand, marginTop: 4 },
  helper: { color: theme.color.onSurfaceMuted, fontSize: 11, marginTop: 6 },
}));
