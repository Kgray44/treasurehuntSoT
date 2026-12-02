package com.voyagewright.landfall;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;
import android.widget.FrameLayout;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Collections;
import java.util.UUID;

/** Native acquisition only. One Voyage on the authenticated server owns all progression. */
public final class LandfallActivity extends androidx.activity.ComponentActivity implements LocationListener {
  private WebView web;
  private ParallaxLocalRuntime spatial;
  private Runnable spatialPermissionReply;
  @Override public void onWindowFocusChanged(boolean focused){
    super.onWindowFocusChanged(focused);
    if(web!=null)LandfallOpeningGeometry.record(web);
  }
  private LocationManager locations;
  private SextantPosition sextantPosition;
  private String selectedLocationProvider = "NONE";
  private int locationCallbacks;
  private String origin;
  private boolean foreground;
  private boolean acquiring;
  private JavaScriptReplyProxy permissionReply;
  private String permissionRequestId;
  private Runnable sextantPermissionReply;
  private LandfallSensors sensors;
  private SextantSensors sextant;
  private SextantHaptics sextantHaptics;
  private LandfallHardware hardware;
  private LandfallUwbDriver uwb;
  private LandfallPrivateStore privateStore;
  private LandfallPower power;
  private long requestedInterval=5000;
  private boolean requestedPrecise;
  private static final int LOCATION_REQUEST = 41;

  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    origin = BuildConfig.LANDFALL_ORIGIN;
    if (BuildConfig.DEBUG && getIntent().getStringExtra("labOrigin") != null) {
      String lab = getIntent().getStringExtra("labOrigin");
      if (lab.matches("http://(10\\.0\\.2\\.2|127\\.0\\.0\\.1):[0-9]{2,5}")) origin = lab;
    }
    if (origin.isEmpty()) { TextView message = new TextView(this); message.setText("Landfall companion is not configured. Build with your VoyageWright HTTPS origin."); setContentView(message); return; }
    privateStore = new LandfallPrivateStore(origin);
    locations = (LocationManager)getSystemService(LOCATION_SERVICE);
    sextantPosition = new SextantPosition(this,locations,this,this::event);
    sextant = new SextantSensors(this, this::event);
    sextantHaptics = new SextantHaptics(this);
    sensors = new LandfallSensors(sextant);
    hardware = new LandfallHardware(this, this::event);
    uwb = LandfallUwbDriver.create(this, this::event);
    power = new LandfallPower(this, this::powerChanged);
    power.watch();
    web = new WebView(this);
    // The owned emulator harness attaches only to debug builds. Release WebViews
    // must not expose authenticated Player state through a debugging socket.
    WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
    web.getSettings().setJavaScriptEnabled(true);
    web.getSettings().setDomStorageEnabled(true);
    web.getSettings().setAllowFileAccess(false);
    web.getSettings().setAllowContentAccess(false);
    web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    web.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return !isAllowed(request.getUrl());
      }
      @Override public void onPageFinished(WebView view, String url) {
        LandfallOpeningGeometry.record(view);
        if (isAllowed(Uri.parse(url))) view.evaluateJavascript(bridgeScript(), null);
      }
    });
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      TextView message = new TextView(this); message.setText("Update Android System WebView to enable native navigation. Your browser chart remains available."); setContentView(message); return;
    }
    WebViewCompat.addWebMessageListener(web, "LandfallHost", Collections.singleton(origin), (view, message, source, mainFrame, reply) -> {
      if (!mainFrame || !source.toString().equals(origin) || message.getData() == null || message.getData().getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 16384) return;
      try { command(new JSONObject(message.getData()), reply); }
      catch (Exception ignored) { /* No coordinates, tokens or page payloads enter logs. */ }
    });
    if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT))
      WebViewCompat.addDocumentStartJavaScript(web, bridgeScript(), Collections.singleton(origin));
    FrameLayout content = new FrameLayout(this);
    content.setBackgroundColor(0xff0a1212);
    if (android.os.Build.VERSION.SDK_INT >= 30) {
      android.view.WindowInsetsController controller = getWindow().getInsetsController();
      if (controller != null) controller.setSystemBarsAppearance(0,
        android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
    } else {
      getWindow().getDecorView().setSystemUiVisibility(0);
      getWindow().setStatusBarColor(0xff0a1212);
      getWindow().setNavigationBarColor(0xff0a1212);
    }
    content.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    content.setOnApplyWindowInsetsListener((view, insets) -> {
      int left, top, right, bottom;
      if (android.os.Build.VERSION.SDK_INT >= 30) {
        android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout());
        left=bars.left;top=bars.top;right=bars.right;bottom=bars.bottom;
      } else {
        left=insets.getSystemWindowInsetLeft();top=insets.getSystemWindowInsetTop();right=insets.getSystemWindowInsetRight();bottom=insets.getSystemWindowInsetBottom();
        android.view.DisplayCutout cutout=insets.getDisplayCutout();
        if(cutout!=null){left=Math.max(left,cutout.getSafeInsetLeft());top=Math.max(top,cutout.getSafeInsetTop());right=Math.max(right,cutout.getSafeInsetRight());bottom=Math.max(bottom,cutout.getSafeInsetBottom());}
      }
      // Lay out the WebView inside the safe bounds, so fixed Journal controls
      // and its CSS viewport cannot cover system bars or display cutouts.
      view.setPadding(left,top,right,bottom);
      return insets;
    });
    setContentView(content);
    LandfallOpeningGeometry.observe(web);
    content.requestApplyInsets();
    // Owned debug fixtures attach and authenticate before loading the Journal.
    // The blank page cannot use the origin-restricted native bridge.
    if(BuildConfig.DEBUG && origin.matches("http://(10\\.0\\.2\\.2|127\\.0\\.0\\.1):[0-9]{2,5}") && getIntent().getBooleanExtra("labBootstrap",false))web.loadUrl("about:blank");
    else openReturn(getIntent());
  }
  private boolean isAllowed(Uri url) {
    Uri allowed = Uri.parse(origin);
    return allowed.getScheme().equals(url.getScheme()) && allowed.getHost().equals(url.getHost()) && allowed.getPort() == url.getPort() && url.getUserInfo() == null;
  }
  private String bridgeScript() {
    return "(()=>{if(window.LandfallNative||!window.LandfallHost)return;const pending=new Map();LandfallHost.onmessage=e=>{try{const m=JSON.parse(e.data);const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);p.resolve(m.value)}}catch{}};Object.defineProperty(window,'LandfallNative',{value:Object.freeze({version:1,platform:'ANDROID',request:message=>new Promise((resolve,reject)=>{const request=JSON.parse(message),id=request.id;const timeout=request.operation==='SPATIAL_SCENE_COMMIT'?65000:15000;const timer=setTimeout(()=>{pending.delete(id);reject(Error('NATIVE_TIMEOUT'))},timeout);pending.set(id,{resolve,timer});LandfallHost.postMessage(message)})}),configurable:false})})()";
  }
  private void reply(JavaScriptReplyProxy proxy, String id, JSONObject value) {
    try { proxy.postMessage(new JSONObject().put("id", id).put("value", value).toString()); } catch (Exception ignored) {}
  }
  private JSONObject state(String value) throws Exception { return new JSONObject().put("state", value); }
  private boolean cameraFreeFixture() {
    return BuildConfig.DEBUG && ParallaxModelCache.allowedSoftwareFixture(true, origin, getIntent().getBooleanExtra("labCameraFree", false));
  }
  private JSONObject spatialState() throws Exception {
    JSONObject value = ParallaxLocalRuntime.state(this);
    if (BuildConfig.DEBUG && cameraFreeFixture()) value.put("softwareFixture", "FILAMENT_CAMERA_FREE_V1");
    return value;
  }
  private String permission() {
    if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) return "GRANTED";
    if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) return "APPROXIMATE";
    return "DENIED";
  }
  private void command(JSONObject request, JavaScriptReplyProxy proxy) throws Exception {
    if (request.optInt("version") != 1) return;
    String id = request.getString("id");
    if (!id.matches("[A-Za-z0-9-]{1,128}")) return;
    String operation = request.getString("operation");
    JSONObject payload = request.optJSONObject("payload");
    if (payload == null) payload = new JSONObject();
    switch (operation) {
      case "SPATIAL_STATE": { JSONObject state=spatialState(); if (Boolean.TRUE.equals(payload.opt("sceneCapabilities"))) state.put("sceneOpacity",true); reply(proxy,id,state); break; }
      case "SPATIAL_PERMISSION":
        if(!foreground || spatialPermissionReply!=null){reply(proxy,id,new JSONObject().put("supported",false).put("permission","RESTRICTED"));break;}
        if(cameraFreeFixture()){reply(proxy,id,spatialState());break;}
        if(checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED){reply(proxy,id,ParallaxLocalRuntime.state(this));break;}
        spatialPermissionReply=()->{try{reply(proxy,id,ParallaxLocalRuntime.state(this));}catch(Exception ignored){}};
        requestPermissions(new String[]{Manifest.permission.CAMERA},49);break;
      case "SPATIAL_START":
        if(!foreground || spatial!=null || hardware.cameraBusy() || power.critical()){reply(proxy,id,new JSONObject().put("accepted",false));break;}
        String spatialSession=payload.optString("sessionId"); int spatialEpoch=payload.optInt("epoch",-1);
        if(!ParallaxSceneTransfer.validStart(payload)){reply(proxy,id,new JSONObject().put("accepted",false));break;}
        ParallaxLocalRuntime owner=new ParallaxLocalRuntime(this,value->{try{event(value);}catch(Exception ignored){}},spatialSession,spatialEpoch,()->{if(spatial!=null && spatial.transfer.sessionId.equals(spatialSession))spatial=null;},payload.getInt("sceneTransferVersion"),payload.getString("versionChecksum"),payload.getString("instanceId"),origin,cameraFreeFixture());
        spatial=owner; boolean started=owner.start(); if(!started && spatial==owner)spatial=null;
        reply(proxy,id,new JSONObject().put("accepted",started).put("sceneTransferVersion",payload.getInt("sceneTransferVersion")).put("sessionId",spatialSession).put("epoch",spatialEpoch));break;
      case "SPATIAL_PLACE":reply(proxy,id,spatial==null || !spatial.transfer.matches(payload)?new JSONObject().put("pose",JSONObject.NULL):spatial.placement(payload.optString("alignment")));break;
      case "SPATIAL_RENDER":reply(proxy,id,new JSONObject().put("accepted",false));break;
      case "SPATIAL_SCENE_BEGIN":
        boolean begun=spatial!=null && spatial.transfer.begin(payload,android.os.SystemClock.elapsedRealtime());
        if(begun){ParallaxSceneTransfer owned=spatial.transfer;new android.os.Handler(getMainLooper()).postDelayed(()->owned.expire(android.os.SystemClock.elapsedRealtime()),ParallaxSceneTransfer.TIMEOUT_MS);}
        reply(proxy,id,new JSONObject().put("accepted",begun));break;
      case "SPATIAL_SCENE_CHUNK":reply(proxy,id,new JSONObject().put("accepted",spatial!=null && spatial.transfer.chunk(payload,android.os.SystemClock.elapsedRealtime())));break;
      case "SPATIAL_SCENE_COMMIT":
        JSONObject delivery=spatial==null?null:spatial.transfer.commitScene(payload,android.os.SystemClock.elapsedRealtime());
        if(delivery==null)reply(proxy,id,new JSONObject().put("accepted",false));
        else spatial.renderScene(delivery,accepted->{try{reply(proxy,id,new JSONObject().put("accepted",accepted));}catch(Exception ignored){}});
        break;
      case "SPATIAL_SCENE_ABORT":reply(proxy,id,new JSONObject().put("accepted",spatial!=null && spatial.abortScene(payload)));break;
      case "SPATIAL_STOP":if(spatial!=null && spatial.transfer.matches(payload))spatial.stop();reply(proxy,id,new JSONObject().put("accepted",true));break;

      case "LOCATION_PERMISSION_STATE": reply(proxy, id, state(permission())); break;
      case "LOCATION_STATE":
        reply(proxy,id,new JSONObject().put("provider",selectedLocationProvider).put("registered",acquiring).put("enabled",!selectedLocationProvider.equals("NONE") && locations.isProviderEnabled(selectedLocationProvider)).put("permission",permission()).put("nativeCallbacks",sextantPosition.callbackCount()));
        break;
      case "LOCATION_PERMISSION":
        if (!foreground || permissionReply != null) { reply(proxy, id, state("UNAVAILABLE")); break; }
        if (!permission().equals("DENIED")) { reply(proxy, id, state(permission())); break; }
        permissionReply = proxy; permissionRequestId = id;
        requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, LOCATION_REQUEST);
        break;
      case "LOCATION_START":
        if (!foreground || payload.optBoolean("background") || permission().equals("DENIED")) { reply(proxy, id, new JSONObject().put("accepted", false)); break; }
        long interval = payload.optLong("intervalMs", 5000);
        if (interval < 1000 || interval > 60000) { reply(proxy, id, new JSONObject().put("accepted", false)); break; }
        requestedInterval=interval;requestedPrecise=payload.optBoolean("precise");
        reply(proxy,id,new JSONObject().put("accepted",startLocation()));
        break;
      case "LOCATION_STOP": stopLocation(); reply(proxy, id, new JSONObject().put("accepted", true)); break;
      case "BACKGROUND_PERMISSION":
        // Android requires a separate settings-based background grant. No launch-time sweep.
        if (!foreground || permission().equals("DENIED")) { reply(proxy, id, state("DENIED")); break; }
        if (android.os.Build.VERSION.SDK_INT < 29 || checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED) { reply(proxy, id, state("GRANTED")); break; }
        startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
        reply(proxy, id, state("PROMPTABLE")); break;
      case "NOTIFICATION_PERMISSION":
        if (!foreground) { reply(proxy,id,state("UNAVAILABLE"));break; }
        if (android.os.Build.VERSION.SDK_INT<33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED) reply(proxy,id,state("GRANTED"));
        else { requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},43);reply(proxy,id,state("PROMPTABLE")); }
        break;
      case "GEOFENCE_REGISTER": registerGeofence(payload, proxy, id); break;
      case "GEOFENCE_CLEAR": LandfallGeofences.clear(this, accepted -> {try{reply(proxy,id,new JSONObject().put("accepted",accepted));}catch(Exception ignored){}}); break;
      case "POWER_STATE": reply(proxy,id,power.snapshot());break;
      case "SEXTANT_STATE":
        JSONObject sensorState=sextant.snapshot(foreground && !power.critical()),states=sensorState.getJSONObject("states"),hardwareStates=hardware.capabilityStates(foreground && !power.critical());
        for(java.util.Iterator<String> keys=hardwareStates.keys();keys.hasNext();){String key=keys.next();states.put(key,hardwareStates.get(key));}
        JSONObject uwbState=uwb.state();
        String rangingPermission=android.os.Build.VERSION.SDK_INT>=36?"android.permission.RANGING":"android.permission.UWB_RANGING";
        String rangingGrant=checkSelfPermission(rangingPermission)==PackageManager.PERMISSION_GRANTED?"GRANTED":"PROMPT";
        states.put("sextant.nearby.uwb.range",SextantHardware.capabilityState(uwbState.optBoolean("supported")?"SUPPORTED":"UNSUPPORTED",rangingGrant,foreground && !power.critical(),false,"READY".equals(uwbState.optString("state"))));
        states.put("sextant.lifecycle.background",SextantHardware.capabilityState("UNSUPPORTED","NOT_REQUIRED",foreground,false));
        states.put(SextantPosition.CAPABILITY,sextantPosition.snapshot(foreground && !power.critical()));
        reply(proxy,id,sensorState.put("hapticTier",sextantHaptics.tier()));break;
      case "SEXTANT_START":
        sextant.setConstrained(power.constrained());sextantPosition.setConstrained(power.constrained());
        boolean positionRequest=payload.optJSONArray("capabilities")!=null && payload.optJSONArray("capabilities").length()==1 && SextantPosition.CAPABILITY.equals(payload.optJSONArray("capabilities").optString(0));
        reply(proxy,id,positionRequest?sextantPosition.start(payload,foreground && !power.critical()):sextant.start(payload,foreground && !power.critical()));break;
      case "SEXTANT_STOP": sextant.stop(payload.optString("leaseId"));sextantPosition.stop(payload.optString("leaseId"));reply(proxy,id,new JSONObject().put("accepted",true));break;
      case "SEXTANT_UPDATE": reply(proxy,id,new JSONObject().put("accepted",sextant.update(payload.optString("leaseId"),payload.optInt("intervalMs")) || sextantPosition.update(payload.optString("leaseId"),payload.optInt("intervalMs"))));break;
      case "SEXTANT_PERMISSION":
        String capability=payload.optString("capabilityId");
        if(!foreground || sextantPermissionReply!=null){reply(proxy,id,state("RESTRICTED"));break;}
        if(capability.equals(SextantPosition.CAPABILITY)){
          if(sextantPosition.permitted())reply(proxy,id,state("GRANTED"));
          else{sextantPermissionReply=()->{try{reply(proxy,id,state(sextantPosition.permitted()?"GRANTED":"DENIED"));}catch(Exception ignored){}};requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION},51);}
          break;
        }
        String sensorPermission=sextant.permissionState(capability);
        if(sensorPermission.equals("PROMPT") && capability.equals("sextant.motion.pedometer")){
          sextantPermissionReply=()->{try{reply(proxy,id,state(sextant.permissionState(capability).equals("GRANTED")?"GRANTED":"DENIED"));}catch(Exception ignored){}};
          requestPermissions(new String[]{Manifest.permission.ACTIVITY_RECOGNITION},50);
        }else reply(proxy,id,state(sensorPermission));break;
      case "SEXTANT_HAPTIC": reply(proxy,id,sextantHaptics.execute(payload,foreground,power.critical()));break;
      case "SEXTANT_HAPTIC_STOP": sextantHaptics.stop(payload.optString("leaseId"));reply(proxy,id,new JSONObject().put("accepted",true));break;
      case "SENSORS_START": reply(proxy, id, new JSONObject().put("accepted", sensors.start(foreground && !power.constrained()))); break;
      case "SENSORS_STOP": sensors.stop(); reply(proxy, id, new JSONObject().put("accepted", true)); break;
      case "BLE_START": reply(proxy, id, state(hardware.startBle(foreground && !power.constrained(),payload.optString("scanId")))); break;
      case "BLE_STOP": hardware.stopBle(payload.optString("scanId")); reply(proxy, id, new JSONObject().put("accepted", true)); break;
      case "UWB_STATE": reply(proxy,id,uwb.state());break;
      case "UWB_PREPARE": uwb.prepare(payload,foreground && !power.critical(),value -> { try {reply(proxy,id,value);}catch(Exception ignored){} });break;
      case "UWB_START": reply(proxy,id,uwb.start(payload,foreground && !power.critical()));break;
      case "UWB_STOP": uwb.stop();reply(proxy,id,new JSONObject().put("accepted",true));break;
      case "NFC_READ": reply(proxy, id, state(hardware.startNfc(foreground && !power.constrained(),payload.optString("scanId")))); break;
      case "QR_SCAN":
        reply(proxy,id,state(hardware.startQr(foreground && !power.constrained() && spatial==null,payload.optString("scanId"),(android.view.ViewGroup)web.getParent())));break;
      case "INTERACTION_STOP": hardware.stopInteractions(payload.optString("scanId"));reply(proxy,id,new JSONObject().put("accepted",true));break;
      case "PRIVATE_STORE_PUT": reply(proxy,id,new JSONObject().put("accepted",foreground && privateStore.put(this,payload.optString("key"),payload.optString("value"),payload.optLong("expiresAt")))); break;
      case "PRIVATE_STORE_GET": reply(proxy,id,new JSONObject().put("value",foreground ? privateStore.get(this,payload.optString("key")) : JSONObject.NULL)); break;
      case "PRIVATE_STORE_LIST": reply(proxy,id,new JSONObject().put("keys",foreground ? privateStore.list(this) : new JSONArray())); break;
      case "PRIVATE_STORE_DELETE": if(foreground)privateStore.remove(this,payload.optString("key"));reply(proxy,id,new JSONObject().put("accepted",foreground));break;
      case "CLEAR_PRIVATE_DATA": stopLocation(); sextant.stopAll("BACKGROUND"); sextantPosition.stopAll("BACKGROUND"); sextantHaptics.stopAll(); sensors.stop(); hardware.stop(); uwb.stop(); privateStore.clear(this); web.clearCache(true); LandfallGeofences.clear(this,accepted -> {try{reply(proxy,id,new JSONObject().put("accepted",accepted));}catch(Exception ignored){}}); break;
      default: reply(proxy, id, state("UNSUPPORTED"));
    }
  }
  private void registerGeofence(JSONObject payload, JavaScriptReplyProxy proxy, String id) throws Exception {
    if (!foreground || !permission().equals("GRANTED") || (android.os.Build.VERSION.SDK_INT >= 29 && checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED)) { reply(proxy, id, state("PERMISSION_REQUIRED")); return; }
    LandfallGeofences.register(this,payload,() -> foreground && !isDestroyed(),result -> {try{reply(proxy,id,state(result));}catch(Exception ignored){}});
  }
  private void stopLocation() { if (sextantPosition != null) sextantPosition.stopLegacy(); acquiring = false; selectedLocationProvider = "NONE"; }
  private boolean startLocation(){
    stopLocation();if(!foreground || permission().equals("DENIED") || power.critical())return false;
    acquiring=sextantPosition.startLegacy(power.interval(requestedInterval),requestedPrecise);
    selectedLocationProvider=sextantPosition.provider();return acquiring;
  }
  private void powerChanged(){
    if(!foreground || power==null)return;
    if(power.constrained() && sensors!=null)sensors.stop();
    if(sextant!=null)sextant.setConstrained(power.constrained());
    if(sextantPosition!=null)sextantPosition.setConstrained(power.constrained());
    if(power.critical() && sextantPosition!=null)sextantPosition.stopAll("POWER");
    if(power.critical() && sextant!=null)sextant.stopAll("POWER");
    if(power.critical() && sextantHaptics!=null)sextantHaptics.stopAll();
    if(power.constrained() && hardware!=null){hardware.stopInteractions();hardware.stopBle();}
    if(power.critical() && hardware!=null)hardware.stop();
    if(power.critical() && uwb!=null)uwb.stop();
    if(acquiring && !startLocation())try{event(new JSONObject().put("type","error"));}catch(Exception ignored){}
    try{event(new JSONObject().put("type","power").put("power",power.snapshot()));}catch(Exception ignored){}
  }
  private void event(JSONObject value) {
    if (web == null || !foreground || !isAllowed(Uri.parse(web.getUrl()==null ? origin : web.getUrl()))) return;
    runOnUiThread(() -> {
      if(web==null || (!foreground && !value.optString("type").equals("lifecycle")) || !isAllowed(Uri.parse(web.getUrl()==null ? origin : web.getUrl())))return;
      web.evaluateJavascript("window.dispatchEvent(new CustomEvent('landfall-native-event',{detail:" + value.toString() + "}))", null);
    });
  }
  @Override public void onLocationChanged(Location location) {
    if(locationCallbacks<100000)locationCallbacks++;
    if (!acquiring || !foreground || permission().equals("DENIED")) { stopLocation(); return; }
    try {
      JSONObject fix = new JSONObject().put("id", UUID.randomUUID().toString()).put("timestamp", location.getTime()).put("latitude", location.getLatitude()).put("longitude", location.getLongitude()).put("accuracyMeters", location.getAccuracy());
      if (location.hasBearing()) fix.put("headingDegrees", location.getBearing());
      if (location.hasSpeed()) fix.put("speedMetersPerSecond", location.getSpeed());
      if (location.hasAltitude() && location.hasVerticalAccuracy()) { fix.put("altitudeMeters", location.getAltitude()); fix.put("altitudeAccuracyMeters", location.getVerticalAccuracyMeters()); }
      event(new JSONObject().put("type", "fix").put("fix", fix));
    } catch (Exception ignored) {}
  }
  @Override public void onProviderDisabled(String provider) { try { event(new JSONObject().put("type", "error")); } catch(Exception ignored){} }
  @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
    super.onRequestPermissionsResult(code, permissions, results);
    if(code==49 && spatialPermissionReply!=null){Runnable pending=spatialPermissionReply;spatialPermissionReply=null;pending.run();}
    if((code==50 || code==51) && sextantPermissionReply!=null){Runnable pending=sextantPermissionReply;sextantPermissionReply=null;pending.run();}
    if (code == LOCATION_REQUEST && permissionReply != null) { try { reply(permissionReply, permissionRequestId, state(permission())); } catch(Exception ignored){} permissionReply=null; permissionRequestId=null; }
  }
  @Override public void onResume() { super.onResume(); foreground=true; if (web!=null) { web.onResume(); try { event(new JSONObject().put("type", "lifecycle").put("state", "FOREGROUND").put("pendingHints", LandfallSecureHints.read(this))); } catch(Exception ignored){} } }
  private void openReturn(Intent intent){String handle=intent.getStringExtra("returnHandle");String saved=privateStore.lastJourney(this);web.loadUrl(origin+(handle!=null&&handle.matches("[A-Za-z0-9_-]{32,2048}")?"/player/landfall-return?handle="+Uri.encode(handle):saved!=null?"/player/playthroughs/"+Uri.encode(saved)+"/journal":"/player"));}
  @Override protected void onNewIntent(Intent intent){
    super.onNewIntent(intent);setIntent(intent);
    // An ordinary task/launcher return resumes the existing Chart. Only an
    // opaque notification handle opens a fresh server-reauthorized destination.
    String handle=intent.getStringExtra("returnHandle");
    if(web!=null && handle!=null && handle.matches("[A-Za-z0-9_-]{32,2048}"))openReturn(intent);
  }
  @Override public void onPause() { if(spatial!=null){spatial.stop();spatial=null;} try { event(new JSONObject().put("type", "lifecycle").put("state", "BACKGROUND")); } catch(Exception ignored){} foreground=false; stopLocation(); if(sextant!=null)sextant.stopAll("BACKGROUND"); if(sextantPosition!=null)sextantPosition.stopAll("BACKGROUND"); if(sextantHaptics!=null)sextantHaptics.stopAll(); if(sensors!=null)sensors.stop(); if(hardware!=null)hardware.stop(); if(uwb!=null)uwb.stop(); if(web!=null){web.onPause();LandfallCookiePersistence.request();} super.onPause(); }
  @Override public void onDestroy() { stopLocation(); if(sextant!=null)sextant.stopAll("BACKGROUND"); if(sextantPosition!=null)sextantPosition.stopAll("BACKGROUND"); if(sextantHaptics!=null)sextantHaptics.stopAll(); if(power!=null)power.close(); if(sensors!=null)sensors.stop(); if(hardware!=null)hardware.stop(); if(uwb!=null)uwb.stop(); if(web!=null){LandfallCookiePersistence.request();web.destroy();web=null;} super.onDestroy(); }
}
