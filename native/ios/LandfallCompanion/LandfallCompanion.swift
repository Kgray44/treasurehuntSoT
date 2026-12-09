import Foundation
import Combine
import WebKit
import CoreLocation
import CoreMotion
import UIKit
import UserNotifications

/** Native acquisition and presentation. Canonical progression stays on the authorized One Voyage server. */
final class LandfallCompanion: NSObject, ObservableObject, WKNavigationDelegate, WKScriptMessageHandlerWithReply, CLLocationManagerDelegate, UNUserNotificationCenterDelegate {
    private var spatial: ParallaxLocalRuntime?

    let origin: URL?
    private let location = CLLocationManager()
    private var sextantPosition:SextantPosition?
    private var sextant: SextantSensors?
    private let sextantHaptics = SextantHaptics()
    private var web: WKWebView?
    private var foreground = true
    private var acquiring = false
    private var locationIntervalMs = 5000
    private lazy var locationThrottle = LandfallLocationThrottle(
        intervalMs: { [weak self] in Double(self?.locationIntervalMs ?? 5000) },
        deliver: { [weak self] sample in self?.forwardLocation(sample) })
    private var locationCallbacks = 0
    private var forwardedFixes = 0
    private var systemLocationPaused = false
    private var locationFailure = "NONE"
    private var permissionReply: ((Any?, String?) -> Void)?
    private var geofenceReplies: [String: (Any?, String?) -> Void] = [:]
    private var geofenceRequests: [String: UUID] = [:]
    private let hints = LandfallSecureHints()
    private var hardware: LandfallHardware?
    private var nearby: LandfallNearbyInteraction?
    private var observers: [NSObjectProtocol] = []
    private var pendingReturn:String?
    private var privateStore: LandfallPrivateStore?
    private let power = LandfallPower()
    private var requestedIntervalMs = 5000
    private var requestedPrecise = true
    #if DEBUG
    private var lifecycleDiagnostics:[String:Int]=[:]
    private let lifecycleTraceInstance = UUID().uuidString
    private let lifecycleTraceStart = ProcessInfo.processInfo.systemUptime
    private var lifecycleTraceEvents:[[String:Any]]=[]
    private var lifecycleTraceTruncated=false
    private var lifecycleDocumentEpoch=0
    #endif

    static func allowedOrigin(_ raw: String) -> URL? {
        guard let url = URL(string: raw), let parts = URLComponents(url: url, resolvingAgainstBaseURL: false), parts.scheme == "https", parts.host != nil, parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil, (parts.path.isEmpty || parts.path == "/") else { return nil }
        return url
    }
    override init() {
        var configured = Self.allowedOrigin(Bundle.main.object(forInfoDictionaryKey: "LandfallOrigin") as? String ?? "")
        #if DEBUG
        if let argument = ProcessInfo.processInfo.arguments.first(where: { $0.hasPrefix("--landfall-lab-origin=") }), let url=URL(string: String(argument.dropFirst("--landfall-lab-origin=".count))), url.scheme=="http", url.host=="127.0.0.1", url.port != nil, url.path.isEmpty, url.user==nil, url.password==nil, url.query==nil, url.fragment==nil { configured=url }
        #endif
        // WebKit's app-bound domain list is also required for the persistent
        // public offline shell. An incomplete deployment remains unconfigured.
        if let host = configured?.host {
            let domains = Bundle.main.object(forInfoDictionaryKey: "WKAppBoundDomains") as? [String] ?? []
            if !domains.contains(host) { configured = nil }
        }
        origin = configured
        super.init()
        // A region event can cold-launch the process directly in background.
        // Do not treat that initial state as permission for foreground bridges.
        foreground = UIApplication.shared.applicationState != .background
        if let origin = origin { privateStore = LandfallPrivateStore(origin: origin.absoluteString) }
        location.delegate = self
        sextantPosition=SextantPosition(source:CoreLocationSextantSource(location)){[weak self] value in self?.event(value)}
        UNUserNotificationCenter.current().delegate=self
        observers.append(NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.recordLifecycleDelivery("backgroundNotifications")
            self?.pause()
        })
        observers.append(NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.recordLifecycleDelivery("foregroundNotifications")
            self?.resumeForeground()
        })
        observers.append(NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.recordLifecycleTrace("APPLICATION_WILL_ENTER_FOREGROUND")
        })
        observers.append(NotificationCenter.default.addObserver(forName: UIScene.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] notification in
            self?.recordLifecycleTrace("SCENE_WILL_ENTER_FOREGROUND",notificationScene:notification.object as? UIWindowScene)
        })
        // SwiftUI owns a scene. Its activation must belong to this WebView;
        // another window becoming active cannot resume this companion's leases.
        observers.append(NotificationCenter.default.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: .main) { [weak self] notification in
            self?.recordLifecycleTrace("SCENE_ACTIVE",notificationScene:notification.object as? UIWindowScene)
            guard let self=self,let scene=notification.object as? UIWindowScene,
                  scene === self.web?.window?.windowScene,scene.activationState == .foregroundActive else {return}
            self.recordLifecycleDelivery("sceneForegroundNotifications")
            self.resumeForeground()
        })
        observers.append(NotificationCenter.default.addObserver(forName: UIScene.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] notification in
            self?.recordLifecycleTrace("SCENE_BACKGROUND",notificationScene:notification.object as? UIWindowScene)
            guard let self=self,let scene=notification.object as? UIWindowScene,
                  scene === self.web?.window?.windowScene,scene.activationState == .background else {return}
            self.recordLifecycleDelivery("sceneBackgroundNotifications")
            self.pause()
        })
        sextant = SextantSensors { [weak self] event in self?.event(event) }
        hardware = LandfallHardware { [weak self] event in self?.event(event) }
        nearby = LandfallNearbyInteraction { [weak self] event in self?.event(event) }
        UIDevice.current.isBatteryMonitoringEnabled = true
        _ = ProcessInfo.processInfo.thermalState
        for name in [Notification.Name.NSProcessInfoPowerStateDidChange, ProcessInfo.thermalStateDidChangeNotification, UIDevice.batteryLevelDidChangeNotification] {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in self?.powerChanged() })
        }
    }
    deinit { for observer in observers { NotificationCenter.default.removeObserver(observer) }; location.stopUpdatingLocation(); location.stopUpdatingHeading(); sextant?.stopAll("BACKGROUND"); sextantPosition?.stopAll("BACKGROUND"); sextantHaptics.stopAll() }
    func accepts(_ url: URL?) -> Bool {
        guard let url = url, let origin = origin else { return false }
        return url.scheme == origin.scheme && url.host == origin.host && (url.port ?? 443) == (origin.port ?? 443) && url.user == nil && url.password == nil
    }
    func makeWebView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.limitsNavigationsToAppBoundDomains = true
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "landfall")
        let script = "Object.defineProperty(window,'LandfallNative',{value:Object.freeze({version:1,platform:'IOS',request:message=>window.webkit.messageHandlers.landfall.postMessage(JSON.parse(message))}),configurable:false})"
        configuration.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        web = view
        if let origin = origin {
            var target = URLComponents(url: origin, resolvingAgainstBaseURL: false)!
            if let handle = pendingReturn { target.path = "/player/landfall-return"; target.queryItems = [URLQueryItem(name: "handle", value: handle)] }
            else if let saved = privateStore?.lastJourney() { target.path = "/player/playthroughs/\(saved)/journal" }
            else { target.path = "/player" }
            if let player = target.url { view.load(URLRequest(url: player)); pendingReturn = nil }
        }
        return view
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed=accepts(navigationAction.request.url)
        recordLifecycleTrace(allowed ? "NAVIGATION_ALLOWED" : "NAVIGATION_CANCELLED")
        decisionHandler(allowed ? .allow : .cancel)
    }
    func webView(_ webView:WKWebView,didStartProvisionalNavigation navigation:WKNavigation!) {recordLifecycleTrace("DOCUMENT_STARTED")}
    func webView(_ webView:WKWebView,didCommit navigation:WKNavigation!) {
        #if DEBUG
        lifecycleDocumentEpoch=min(128,lifecycleDocumentEpoch+1)
        #endif
        recordLifecycleTrace("DOCUMENT_COMMITTED")
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {recordLifecycleTrace("DOCUMENT_FINISHED")}
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, accepts(message.frameInfo.request.url), let request = message.body as? [String: Any], request["version"] as? Int == 1,
              let operation = request["operation"] as? String, let id = request["id"] as? String, id.count <= 128,
              JSONSerialization.isValidJSONObject(request), let encoded = try? JSONSerialization.data(withJSONObject: request), encoded.count <= 16384 else { replyHandler(nil, "INVALID_NATIVE_REQUEST"); return }
        let payload = request["payload"] as? [String: Any] ?? [:]
        switch operation {
        case "SPATIAL_STATE":
            var state=ParallaxLocalRuntime.state()
            if ParallaxLocalRuntime.softwareFixtureEnabled(origin:origin) {state["softwareFixture"]="SCENEKIT_CAMERA_FREE_V1"}
            if payload["sceneCapabilities"] as? Bool == true {state["sceneOpacity"]=true}
            replyHandler(state,nil)
        case "SPATIAL_PERMISSION":
            guard foreground else {replyHandler(["supported":false,"permission":"RESTRICTED"],nil);return}
            ParallaxLocalRuntime.permission(reply:replyHandler)
        case "SPATIAL_START":
            let softwareFixture=ParallaxLocalRuntime.softwareFixtureEnabled(origin:origin)
            let cameraAuthorized=ParallaxLocalRuntime.state()["supported"] as? Bool == true && ParallaxLocalRuntime.state()["permission"] as? String == "GRANTED"
            guard foreground,!power.critical,softwareFixture || cameraAuthorized,let presenter=web?.window?.rootViewController,presenter.presentedViewController == nil,spatial == nil else {replyHandler(["accepted":false],nil);return}
            guard ParallaxSceneTransfer.validStart(payload), let sessionId=payload["sessionId"] as? String, let epoch=payload["epoch"] as? Int else { replyHandler(["accepted":false],nil);return }
            let deliveryVersion=payload["sceneTransferVersion"] as? Int ?? 1
            let controller=ParallaxLocalRuntime(sessionId:sessionId,epoch:epoch,deliveryVersion:deliveryVersion,versionChecksum:payload["versionChecksum"] as? String,instanceId:payload["instanceId"] as? String,origin:origin,softwareFixture:softwareFixture,cookies:{ [weak self] done in
                guard let self=self,self.foreground,let web=self.web,self.accepts(web.url) else { done([]);return }
                web.configuration.websiteDataStore.httpCookieStore.getAllCookies(done)
            });controller.emit={ [weak self] value in self?.event(value) };controller.modalPresentationStyle = .fullScreen
            controller.terminated={ [weak self, weak controller] in if let current=self?.spatial, current === controller { self?.spatial=nil } }
            spatial=controller;presenter.present(controller,animated:false);replyHandler(["accepted":true,"sceneTransferVersion":deliveryVersion,"sessionId":sessionId,"epoch":epoch],nil)
        case "SPATIAL_PLACE": replyHandler(["pose":spatial?.transfer.matches(payload) == true ? spatial?.placement(alignment:payload["alignment"] as? String ?? "HORIZONTAL") as Any? ?? NSNull() : NSNull()],nil)
        case "SPATIAL_RENDER": replyHandler(["accepted":false],nil)
        case "SPATIAL_SCENE_BEGIN":
            let begun=spatial?.isStagingScene == false && (spatial?.transfer.begin(payload,ProcessInfo.processInfo.systemUptime*1000) ?? false)
            if begun, let owned=spatial?.transfer { DispatchQueue.main.asyncAfter(deadline:.now()+15) { owned.expire(ProcessInfo.processInfo.systemUptime*1000) } }
            replyHandler(["accepted":begun],nil)
        case "SPATIAL_SCENE_CHUNK": replyHandler(["accepted":spatial?.transfer.chunk(payload,ProcessInfo.processInfo.systemUptime*1000) ?? false],nil)
        case "SPATIAL_SCENE_COMMIT":
            guard let spatial=spatial,let reconstructed=spatial.transfer.commitScene(payload,ProcessInfo.processInfo.systemUptime*1000) else { replyHandler(["accepted":false],nil);return }
            spatial.renderScene(reconstructed) { accepted in replyHandler(["accepted":accepted],nil) }
        case "SPATIAL_SCENE_ABORT": replyHandler(["accepted":spatial?.abortScene(payload) ?? false],nil)
        case "SPATIAL_STOP": if spatial?.transfer.matches(payload) == true { spatial?.stop() };replyHandler(["accepted":true],nil)

        case "PRIVATE_STORE_PUT": replyHandler(["accepted": foreground && (privateStore?.put(payload["key"] as? String ?? "", value: payload["value"] as? String ?? "", expiresAt: payload["expiresAt"] as? Double ?? 0) ?? false)], nil)
        case "PRIVATE_STORE_GET": replyHandler(["value": foreground ? privateStore?.get(payload["key"] as? String ?? "") as Any? ?? NSNull() : NSNull()], nil)
        case "PRIVATE_STORE_LIST": replyHandler(["keys": foreground ? privateStore?.list() ?? [] : []], nil)
        case "PRIVATE_STORE_DELETE": if foreground { privateStore?.remove(payload["key"] as? String ?? "") }; replyHandler(["accepted": foreground], nil)
        case "LOCATION_PERMISSION_STATE": replyHandler(["state": permission()], nil)
        case "LOCATION_STATE":
            replyHandler(["provider":"core-location","registered":acquiring,"enabled":CLLocationManager.locationServicesEnabled(),
              "permission":permission(),"nativeCallbacks":locationCallbacks,"forwardedCallbacks":forwardedFixes,
              "foreground":foreground,"paused":systemLocationPaused,"intervalMs":locationIntervalMs,"failure":locationFailure],nil)
        case "LOCATION_PERMISSION":
            guard foreground, permissionReply == nil else { replyHandler(["state": "UNAVAILABLE"], nil); return }
            if location.authorizationStatus == .notDetermined { permissionReply = replyHandler; location.requestWhenInUseAuthorization() }
            else { replyHandler(["state": permission()], nil) }
        case "LOCATION_START":
            let interval = payload["intervalMs"] as? Int ?? 5000
            guard foreground, !power.critical, payload["background"] as? Bool != true, (1000...60000).contains(interval), ["GRANTED", "APPROXIMATE"].contains(permission()) else { replyHandler(["accepted": false], nil); return }
            requestedIntervalMs = interval; requestedPrecise = payload["precise"] as? Bool == true
            stopLocation(); configureLocationPower(); locationThrottle.start(); systemLocationPaused = false; locationFailure = "NONE"
            acquiring = sextantPosition?.startLegacy(interval:locationIntervalMs,precise:requestedPrecise) ?? false; replyHandler(["accepted": acquiring], nil)
        case "LOCATION_STOP": stopLocation(); replyHandler(["accepted": true], nil)
        case "BACKGROUND_PERMISSION":
            guard foreground, location.authorizationStatus == .authorizedWhenInUse || location.authorizationStatus == .authorizedAlways else { replyHandler(["state": "DENIED"], nil); return }
            if location.authorizationStatus != .authorizedAlways { location.requestAlwaysAuthorization() }
            replyHandler(["state": location.authorizationStatus == .authorizedAlways ? "GRANTED" : "PROMPTABLE"], nil)
        case "GEOFENCE_REGISTER": registerGeofence(payload, reply: replyHandler)
        case "NOTIFICATION_PERMISSION":
            guard foreground else {replyHandler(["state":"UNAVAILABLE"],nil);return}
            notificationPermissionDiagnostic(stage:"REQUESTED",granted:false,callbackOnMain:false)
            UNUserNotificationCenter.current().requestAuthorization(options:[.alert,.sound]){ [weak self] granted,_ in
                let callbackOnMain=Thread.isMainThread
                DispatchQueue.main.async {
                    self?.notificationPermissionDiagnostic(stage:"REPLIED",granted:granted,callbackOnMain:callbackOnMain)
                    replyHandler(["state":granted ? "GRANTED":"DENIED"],nil)
                }
            }
        case "GEOFENCE_CLEAR": clearGeofences(); replyHandler(["accepted": true], nil)
        case "POWER_STATE": replyHandler(power.snapshot(), nil)
        case "SEXTANT_STATE":
            var state=sextant?.snapshot(foreground:foreground && !power.critical) ?? ["version":1,"states":[:],"background":"FOREGROUND_ONLY"],states=state["states"] as? [String:Any] ?? [:]
            for (key,value) in hardware?.capabilityStates(foreground:foreground && !power.critical) ?? [:]{states[key]=value}
            states["sextant.nearby.uwb.range"]=SextantHardware.capabilityState(nearby?.state()["supported"] as? Bool == true ? "SUPPORTED":"UNSUPPORTED","NOT_REQUIRED",foreground && !power.critical)
            states["sextant.lifecycle.background"]=SextantHardware.capabilityState("UNSUPPORTED","NOT_REQUIRED",foreground)
            states[SextantPosition.capability]=sextantPosition?.snapshot(foreground:foreground && !power.critical)
            if spatial != nil{states["sextant.media.camera"]=SextantHardware.capabilityState("SUPPORTED","GRANTED",foreground,true)}
            state["states"]=states;state["hapticTier"]=sextantHaptics.tier;replyHandler(state,nil)
        case "SEXTANT_START":
            sextant?.setConstrained(power.constrained);sextantPosition?.setConstrained(power.constrained)
            let position=(payload["capabilities"] as? [String]) == [SextantPosition.capability]
            replyHandler(position ? sextantPosition?.start(payload,foreground:foreground && !power.critical) ?? ["accepted":false] : sextant?.start(payload,foreground:foreground && !power.critical) ?? ["accepted":false],nil)
        case "SEXTANT_STOP": sextant?.stop(payload["leaseId"] as? String ?? "");sextantPosition?.stop(payload["leaseId"] as? String ?? "");replyHandler(["accepted":true],nil)
        case "SEXTANT_UPDATE": replyHandler(["accepted":(sextant?.update(payload["leaseId"] as? String ?? "",interval:payload["intervalMs"] as? Int ?? 0) ?? false) || (sextantPosition?.update(payload["leaseId"] as? String ?? "",interval:payload["intervalMs"] as? Int ?? 0) ?? false)],nil)
        case "SEXTANT_PERMISSION":
            let capability=payload["capabilityId"] as? String ?? ""
            guard foreground else{replyHandler(["state":"RESTRICTED"],nil);return}
            if capability == SextantPosition.capability {
                if location.authorizationStatus == .notDetermined {
                    guard permissionReply == nil else{replyHandler(["state":"RESTRICTED"],nil);return}
                    permissionReply={ [weak self] _,error in let state=self?.sextantPosition?.permission ?? "RESTRICTED";replyHandler(["state":state == "APPROXIMATE" ? "GRANTED":state],error)};location.requestWhenInUseAuthorization()
                }else{let state=sextantPosition?.permission ?? "RESTRICTED";replyHandler(["state":state == "APPROXIMATE" ? "GRANTED":state],nil)}
                return
            }
            if capability == "sextant.heading.estimate",location.authorizationStatus == .notDetermined {
                guard permissionReply == nil else{replyHandler(["state":"RESTRICTED"],nil);return};permissionReply={ [weak self] _,error in replyHandler(["state":self?.sextant?.permission(capability) ?? "RESTRICTED"],error)};location.requestWhenInUseAuthorization()
            }else if let sensors=sextant{sensors.requestPermission(capability){state in replyHandler(["state":state],nil)}}else{replyHandler(["state":"RESTRICTED"],nil)}
        case "SEXTANT_HAPTIC": replyHandler(sextantHaptics.execute(payload,foreground:foreground,critical:power.critical),nil)
        case "SEXTANT_HAPTIC_STOP": sextantHaptics.stop(payload["leaseId"] as? String ?? "");replyHandler(["accepted":true],nil)
        case "SENSORS_START": replyHandler(["accepted": startSensors()], nil)
        case "SENSORS_STOP": stopSensors(); replyHandler(["accepted": true], nil)
        case "BLE_START": replyHandler(["state": hardware?.startBle(foreground: foreground && !power.constrained, scanId: payload["scanId"] as? String ?? "") ?? "UNAVAILABLE"], nil)
        case "BLE_STOP": hardware?.stopBle(scanId: payload["scanId"] as? String ?? ""); replyHandler(["accepted": true], nil)
        case "NI_STATE": replyHandler(nearby?.state() ?? ["state": "UNAVAILABLE"], nil)
        case "NI_PREPARE": replyHandler(nearby?.prepare(foreground: foreground && !power.critical) ?? ["state": "UNAVAILABLE"], nil)
        case "NI_START": replyHandler(nearby?.start(payload, foreground: foreground && !power.critical) ?? ["state": "UNAVAILABLE"], nil)
        case "NI_STOP": nearby?.stop(); replyHandler(["accepted": true], nil)
        case "NFC_READ": replyHandler(["state": hardware?.startNfc(foreground: foreground && !power.constrained, scanId: payload["scanId"] as? String ?? "") ?? "UNAVAILABLE"], nil)
        case "QR_SCAN": replyHandler(["state": hardware?.startQr(foreground: foreground && !power.constrained, scanId: payload["scanId"] as? String ?? "", presenter: web?.window?.rootViewController) ?? "UNAVAILABLE"], nil)
        case "INTERACTION_STOP": hardware?.stopInteractions(scanId: payload["scanId"] as? String ?? ""); replyHandler(["accepted": true], nil)
        case "CLEAR_PRIVATE_DATA":
            spatial?.stop();spatial=nil
            stopLocation(); sextant?.stopAll("BACKGROUND"); sextantPosition?.stopAll("BACKGROUND"); sextantHaptics.stopAll(); stopSensors(); hardware?.stop(); nearby?.stop()
            clearGeofences(); privateStore?.clear()
            UNUserNotificationCenter.current().removeAllPendingNotificationRequests()
            UNUserNotificationCenter.current().removeAllDeliveredNotifications()
            replyHandler(["accepted": true], nil)
        default: replyHandler(["state": "UNSUPPORTED"], nil)
        }
    }
    private func permission() -> String {
        switch location.authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways: return location.accuracyAuthorization == .fullAccuracy ? "GRANTED" : "APPROXIMATE"
        case .notDetermined: return "PROMPTABLE"
        case .denied, .restricted: return "DENIED"
        @unknown default: return "UNAVAILABLE"
        }
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        sextantPosition?.authorizationChanged()
        // A pending fix belongs to the previous precision/permission epoch.
        // In particular, never deliver a precise fix after an approximate grant.
        if acquiring { locationThrottle.start() }
        if manager.authorizationStatus != .notDetermined { permissionReply?(["state": permission()], nil); permissionReply = nil }
        if !["GRANTED", "APPROXIMATE"].contains(permission()) { stopLocation(); sextantPosition?.stopAll("PERMISSION");clearGeofences() }
        else if manager.authorizationStatus != .authorizedAlways { clearGeofences() }
        event(["type": "permission", "state": permission()])
    }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        locationCallbacks = min(100000,locationCallbacks + locations.count)
        if foreground {for sample in locations.suffix(4){sextantPosition?.acceptLocation(sample)}}
        guard foreground, acquiring, ["GRANTED", "APPROXIMATE"].contains(permission()) else { return }
        for sample in locations.suffix(4) { locationThrottle.receive(sample) }
    }
    private func forwardLocation(_ sample: CLLocation) {
        guard foreground, acquiring, ["GRANTED", "APPROXIMATE"].contains(permission()) else { return }
        systemLocationPaused=false; locationFailure="NONE"
        var fix: [String: Any] = ["id": UUID().uuidString, "timestamp": Int(sample.timestamp.timeIntervalSince1970 * 1000), "latitude": sample.coordinate.latitude, "longitude": sample.coordinate.longitude, "accuracyMeters": sample.horizontalAccuracy]
        if sample.course >= 0 { fix["headingDegrees"] = sample.course }
        if sample.speed >= 0 { fix["speedMetersPerSecond"] = sample.speed }
        if sample.verticalAccuracy > 0 { fix["altitudeMeters"] = sample.altitude; fix["altitudeAccuracyMeters"] = sample.verticalAccuracy }
        forwardedFixes = min(100000,forwardedFixes + 1)
        event(["type": "fix", "fix": fix])
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if let value = error as? CLError, value.code == .locationUnknown { locationFailure="LOCATION_UNKNOWN";return }
        if let value = error as? CLError, value.code == .headingFailure { locationFailure="HEADING_FAILURE";manager.stopUpdatingHeading(); event(["type":"provider-health","family":"HEADING","state":"UNAVAILABLE"]); return }
        if (error as? CLError)?.code == .denied { stopLocation() }
        locationFailure=(error as? CLError)?.code == .denied ? "DENIED":"OTHER"
        event(["type": "error"])
    }
    func locationManagerDidPauseLocationUpdates(_ manager:CLLocationManager) { systemLocationPaused=true; locationThrottle.stop() }
    func locationManagerDidResumeLocationUpdates(_ manager:CLLocationManager) {
        systemLocationPaused=false
        if foreground, acquiring, ["GRANTED","APPROXIMATE"].contains(permission()) {locationThrottle.start()}
    }
    private func registerGeofence(_ payload: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        guard CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self) else { reply(["state": "UNSUPPORTED"], nil); return }
        guard foreground, location.authorizationStatus == .authorizedAlways, CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self), location.monitoredRegions.count < 20,
              let handle = payload["returnHandle"] as? String, (32...2048).contains(handle.count), handle.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil,
              let latitude = payload["latitude"] as? Double, let longitude = payload["longitude"] as? Double, let radius = payload["radiusMeters"] as? Double,
              let expires = payload["expiresAt"] as? Double, latitude.isFinite, longitude.isFinite, abs(latitude)<=90, abs(longitude)<=180, radius>=100, radius<=min(10000, location.maximumRegionMonitoringDistance),
              expires>Date().timeIntervalSince1970*1000, expires-Date().timeIntervalSince1970*1000<=86400000 else { reply(["state": "UNAVAILABLE"], nil); return }
        let region = CLCircularRegion(center: CLLocationCoordinate2D(latitude: latitude, longitude: longitude), radius: radius, identifier: handle)
        guard geofenceReplies[handle] == nil, geofenceReplies.count + location.monitoredRegions.count < 20 else { reply(["state": "UNAVAILABLE"], nil); return }
        region.notifyOnEntry=true; region.notifyOnExit=true
        hints.register(handle:handle,expiresAt:expires,notifications:payload["notifications"] as? Bool==true)
        let request=UUID(); geofenceRequests[handle]=request
        geofenceReplies[handle] = reply
        location.startMonitoring(for: region)
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in
            guard let self=self, self.geofenceRequests[handle] == request, let pending=self.geofenceReplies.removeValue(forKey:handle) else { return }
            self.geofenceRequests.removeValue(forKey:handle)
            self.location.stopMonitoring(for:region); self.hints.remove(handle:handle)
            pending(["state":"UNAVAILABLE"],nil)
        }
    }
    private func clearGeofences() {
        let pending=geofenceReplies; geofenceReplies.removeAll(); geofenceRequests.removeAll()
        for region in location.monitoredRegions { location.stopMonitoring(for:region) }
        hints.clear()
        for reply in pending.values { reply(["state":"UNAVAILABLE"],nil) }
    }
    func locationManager(_ manager: CLLocationManager, didStartMonitoringFor region: CLRegion) {
        geofenceRequests.removeValue(forKey:region.identifier)
        guard let reply=geofenceReplies.removeValue(forKey:region.identifier) else {
            if !hints.active(handle:region.identifier) { manager.stopMonitoring(for:region) }; return
        }
        guard hints.active(handle:region.identifier), manager.authorizationStatus == .authorizedAlways else {
            manager.stopMonitoring(for:region); hints.remove(handle:region.identifier); reply(["state":"UNAVAILABLE"],nil); return
        }
        reply(["state":"GRANTED"],nil)
    }
    func locationManager(_ manager: CLLocationManager, didEnterRegion region: CLRegion) {
        guard hints.active(handle:region.identifier) else {manager.stopMonitoring(for:region);return}
        hints.append(handle:region.identifier,event:"ENTER")
        if hints.notices(handle:region.identifier){let content=UNMutableNotificationContent();content.title="Your journey may be nearby";content.body="Open your current Chart for a fresh check. No visit has been confirmed.";content.userInfo=["returnHandle":region.identifier];UNUserNotificationCenter.current().add(UNNotificationRequest(identifier:region.identifier,content:content,trigger:nil))}
    }
    func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {if hints.active(handle:region.identifier){hints.append(handle:region.identifier,event:"EXIT")}else{manager.stopMonitoring(for:region)} }
    private func notificationPermissionDiagnostic(stage:String,granted:Bool,callbackOnMain:Bool) {
        #if DEBUG
        guard ["REQUESTED","REPLIED"].contains(stage) else {return}
        let file=FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("landfall-notification-debug.json")
        let value:[String:Any]=["stage":stage,"granted":granted,"callbackOnMain":callbackOnMain,"replyOnMain":Thread.isMainThread]
        if let data=try? JSONSerialization.data(withJSONObject:value) {
            try? FileManager.default.createDirectory(at:file.deletingLastPathComponent(),withIntermediateDirectories:true)
            try? data.write(to:file,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
        }
        #endif
    }
    func userNotificationCenter(_ center:UNUserNotificationCenter,didReceive response:UNNotificationResponse,withCompletionHandler completionHandler:@escaping()->Void){
        let callbackOnMain=Thread.isMainThread
        let handle=response.notification.request.content.userInfo["returnHandle"] as? String
        let valid=handle.map{(32...2048).contains($0.count) && $0.range(of:"^[A-Za-z0-9_-]+$",options:.regularExpression) != nil} ?? false
        DispatchQueue.main.async { [weak self] in
            defer {completionHandler()}
            guard let self=self else {return}
            guard valid,let handle=handle else {self.notificationReturnDiagnostic(stage:"INVALID_HANDLE",valid:false,callbackOnMain:callbackOnMain);return}
            self.pendingReturn=handle
            if let origin=self.origin,let url=URL(string:"/player/landfall-return?handle=\(handle)",relativeTo:origin),let web=self.web {
                web.load(URLRequest(url:url));self.pendingReturn=nil
                self.notificationReturnDiagnostic(stage:"NAVIGATION_REQUESTED",valid:true,callbackOnMain:callbackOnMain)
            } else {self.notificationReturnDiagnostic(stage:"PENDING_WEB_VIEW",valid:true,callbackOnMain:callbackOnMain)}
        }
    }
    private func notificationReturnDiagnostic(stage:String,valid:Bool,callbackOnMain:Bool) {
        #if DEBUG
        let file=FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("landfall-notification-return-debug.json")
        let value:[String:Any]=["stage":stage,"validHandle":valid,"callbackOnMain":callbackOnMain,"navigationOnMain":Thread.isMainThread,"webViewAvailable":web != nil]
        if let data=try? JSONSerialization.data(withJSONObject:value) {try? FileManager.default.createDirectory(at:file.deletingLastPathComponent(),withIntermediateDirectories:true);try? data.write(to:file,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])}
        #endif
    }
    func locationManager(_ manager: CLLocationManager, monitoringDidFailFor region: CLRegion?, withError error: Error) {
        if let region=region {
            geofenceRequests.removeValue(forKey:region.identifier)
            manager.stopMonitoring(for:region); hints.remove(handle:region.identifier)
            geofenceReplies.removeValue(forKey:region.identifier)?(["state":"UNAVAILABLE"],nil)
        } else { clearGeofences() }
        event(["type": "provider-health", "family":"GEOFENCE", "state":"UNAVAILABLE"])
    }
    private func startSensors() -> Bool {
        guard foreground, !power.constrained else { return false }
        return sextant?.startLegacy(foreground: foreground) ?? false
    }
    private func stopLocation() { acquiring=false; locationThrottle.stop(); sextantPosition?.stopLegacy() }
    private func configureLocationPower() {
        locationIntervalMs = power.interval(requestedIntervalMs)
        if acquiring {_ = sextantPosition?.startLegacy(interval:locationIntervalMs,precise:requestedPrecise && !power.constrained)}
    }
    private func powerChanged() {
        guard foreground else { return }
        if power.constrained { stopSensors() }
        sextant?.setConstrained(power.constrained)
        sextantPosition?.setConstrained(power.constrained)
        if power.critical {sextantPosition?.stopAll("POWER")}
        if power.critical { sextant?.stopAll("POWER") }
        if power.critical { sextantHaptics.stopAll() }
        if power.constrained { hardware?.stopInteractions();hardware?.stopBle() }
        if power.critical { spatial?.stop();spatial=nil;hardware?.stop(); nearby?.stop(); if acquiring { stopLocation(); event(["type":"error"]) } }
        else if acquiring { configureLocationPower() }
        event(["type":"power", "power":power.snapshot()])
    }
    private func stopSensors() { sextant?.stopLegacy() }
    private func resumeForeground() {
        let observedActive:Bool
        if let scene=web?.window?.windowScene {observedActive=scene.activationState == .foregroundActive}
        else {observedActive=UIApplication.shared.applicationState == .active}
        guard !foreground,observedActive else {recordLifecycleTrace("RESUME_REFUSED");return}
        foreground=true
        recordLifecycleTrace("RESUME_ACCEPTED")
        for region in location.monitoredRegions where !hints.active(handle:region.identifier) {location.stopMonitoring(for:region)}
        event(["type":"lifecycle","state":"FOREGROUND","pendingHints":hints.read()])
    }
    private func pause() { guard foreground else {return}; spatial?.stop();spatial=nil; event(["type":"lifecycle","state":"BACKGROUND"]); foreground=false; stopLocation(); sextant?.stopAll("BACKGROUND"); sextantPosition?.stopAll("BACKGROUND"); sextantHaptics.stopAll(); stopSensors(); hardware?.stop(); nearby?.stop() }
    private func recordLifecycleDelivery(_ key:String) {
        #if DEBUG
        guard origin?.scheme == "http",origin?.host == "127.0.0.1",origin?.port != nil,
              ["foregroundNotifications","backgroundNotifications","sceneForegroundNotifications","sceneBackgroundNotifications","foregroundQueued","backgroundQueued","foregroundDelivered","backgroundDelivered","foregroundFailed","backgroundFailed","foregroundRejected","backgroundRejected","contentProcessTerminations"].contains(key) else {return}
        lifecycleDiagnostics[key]=min(128,(lifecycleDiagnostics[key] ?? 0)+1)
        let events=["foregroundNotifications":"APPLICATION_ACTIVE","backgroundNotifications":"APPLICATION_BACKGROUND","foregroundQueued":"FOREGROUND_QUEUED","backgroundQueued":"BACKGROUND_QUEUED","foregroundRejected":"FOREGROUND_REJECTED","backgroundRejected":"BACKGROUND_REJECTED","contentProcessTerminations":"CONTENT_PROCESS_TERMINATED"]
        if let event=events[key] {recordLifecycleTrace(event)}
        let file=FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("landfall-lifecycle-debug.json")
        if let data=try? JSONSerialization.data(withJSONObject:lifecycleDiagnostics) {
            try? FileManager.default.createDirectory(at:file.deletingLastPathComponent(),withIntermediateDirectories:true)
            try? data.write(to:file,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
        }
        #endif
    }
    private func recordLifecycleTrace(_ event:String,notificationScene:UIWindowScene?=nil,dispatchDocumentEpoch:Int?=nil,javascriptDispatchResult:Bool?=nil) {
        #if DEBUG
        guard origin?.scheme == "http",origin?.host == "127.0.0.1",origin?.port != nil else {return}
        if lifecycleTraceEvents.count < 64 {
            let appState:String
            switch UIApplication.shared.applicationState {case .active:appState="ACTIVE";case .inactive:appState="INACTIVE";case .background:appState="BACKGROUND";@unknown default:appState="UNKNOWN"}
            let sceneState:String
            if let scene=web?.window?.windowScene {
                switch scene.activationState {case .unattached:sceneState="UNATTACHED";case .foregroundActive:sceneState="FOREGROUND_ACTIVE";case .foregroundInactive:sceneState="FOREGROUND_INACTIVE";case .background:sceneState="BACKGROUND";@unknown default:sceneState="UNKNOWN"}
            } else {sceneState="UNAVAILABLE"}
            var row:[String:Any]=["sequence":lifecycleTraceEvents.count+1,"elapsedMs":min(3600000,max(0,Int((ProcessInfo.processInfo.systemUptime-lifecycleTraceStart)*1000))),"event":event,"appState":appState,"owningSceneState":sceneState,"foreground":foreground,"documentEpoch":lifecycleDocumentEpoch]
            if let scene=notificationScene {row["notificationSceneOwned"]=scene === web?.window?.windowScene}
            if let epoch=dispatchDocumentEpoch {row["dispatchDocumentEpoch"]=epoch}
            if let result=javascriptDispatchResult {row["javascriptDispatchResult"]=result}
            lifecycleTraceEvents.append(row)
        } else {lifecycleTraceTruncated=true}
        let trace:[String:Any]=["version":1,"instance":lifecycleTraceInstance,"truncated":lifecycleTraceTruncated,"events":lifecycleTraceEvents]
        let file=FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("landfall-lifecycle-trace.json")
        if let data=try? JSONSerialization.data(withJSONObject:trace) {
            try? FileManager.default.createDirectory(at:file.deletingLastPathComponent(),withIntermediateDirectories:true)
            try? data.write(to:file,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
        }
        #endif
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {recordLifecycleDelivery("contentProcessTerminations")}
    private func event(_ payload: [String: Any]) {
        let lifecycle=payload["type"] as? String == "lifecycle" ? payload["state"] as? String : nil
        let prefix=lifecycle == "FOREGROUND" ? "foreground" : lifecycle == "BACKGROUND" ? "background" : nil
        guard foreground, let web=web, accepts(web.url), JSONSerialization.isValidJSONObject(payload), let data=try? JSONSerialization.data(withJSONObject: payload, options: [.fragmentsAllowed]), let json=String(data: data, encoding: .utf8) else { if let prefix=prefix {recordLifecycleDelivery(prefix+"Rejected")}; return }
        if let prefix=prefix {recordLifecycleDelivery(prefix+"Queued")}
        #if DEBUG
        let dispatchEpoch=lifecycleDocumentEpoch
        #else
        let dispatchEpoch:Int?=nil
        #endif
        DispatchQueue.main.async { [weak self] in
            guard let self=self else {return}
            guard self.accepts(web.url), self.foreground || payload["type"] as? String == "lifecycle" else {if prefix != nil {self.recordLifecycleTrace("DISPATCH_REFUSED",dispatchDocumentEpoch:dispatchEpoch)};return}
            web.evaluateJavaScript("window.dispatchEvent(new CustomEvent('landfall-native-event',{detail:\(json)}))") { [weak self] value,error in
                if let prefix=prefix {self?.recordLifecycleTrace(prefix == "foreground" ? (error == nil ? "FOREGROUND_DELIVERED" : "FOREGROUND_FAILED") : (error == nil ? "BACKGROUND_DELIVERED" : "BACKGROUND_FAILED"),dispatchDocumentEpoch:dispatchEpoch,javascriptDispatchResult:value as? Bool)}
                if let prefix=prefix {self?.recordLifecycleDelivery(prefix+(error == nil ? "Delivered" : "Failed"))}
            }
        }
    }
}
