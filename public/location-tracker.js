/* Foreground-only GPS tracking. No location history or network requests live here. */
(function(root){
  'use strict';
  function distance(a,b){
    const rad=Math.PI/180,dlat=(b.latitude-a.latitude)*rad,dlon=(b.longitude-a.longitude)*rad;
    const h=Math.sin(dlat/2)**2+Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin(dlon/2)**2;
    return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));
  }
  class Tracker {
    constructor(options){
      this.geo=options.geolocation;this.upload=options.onPosition;this.report=options.onState||(()=>{});
      this.now=options.now||Date.now;this.delay=options.setTimeout||setTimeout;this.cancel=options.clearTimeout||clearTimeout;
      this.min=options.minIntervalMs??60000;this.movement=options.movementMeters??500;this.heartbeat=options.heartbeatMs??600000;
      this.enabled=false;this.visible=true;this.epoch=0;this.watch=null;this.pending=null;this.busy=false;this.last=null;this.attempt=-Infinity;
    }
    state(value){this.report(value);}
    start(){if(this.enabled)return;this.enabled=true;this.resume();}
    stop(){this.enabled=false;this.pause();this.state('stopped');}
    setVisible(value){value=!!value;if(this.visible===value)return;this.visible=value;if(value)this.resume();else{this.pause();if(this.enabled)this.state('paused');}}
    pause(){
      this.epoch++;if(this.watch!==null)this.geo?.clearWatch(this.watch);this.watch=null;
      if(this.timer!=null)this.cancel(this.timer);if(this.pulse!=null)this.cancel(this.pulse);this.timer=this.pulse=null;this.pending=null;
    }
    resume(){
      if(!this.enabled||!this.visible||this.watch!==null)return;
      if(!this.geo){this.state('unavailable');return;}
      const epoch=++this.epoch,active=()=>this.enabled&&this.visible&&this.epoch===epoch;
      const success=p=>{if(active())this.receive(p,epoch);};
      const error=e=>{if(!active())return;if(e?.code===1){this.stop();this.state('denied');}else this.state('waiting');};
      this.state('locating');
      try{this.watch=this.geo.watchPosition(success,error,{enableHighAccuracy:false,maximumAge:30000,timeout:20000});}
      catch{this.state('unavailable');}
      const heartbeat=()=>{if(!active())return;this.geo.getCurrentPosition(success,error,{enableHighAccuracy:false,maximumAge:30000,timeout:20000});this.pulse=this.delay(heartbeat,this.heartbeat);};
      this.pulse=this.delay(heartbeat,this.heartbeat);
    }
    receive(position,epoch){
      const c=position?.coords,at=Number(position?.timestamp);
      if(!c||!Number.isFinite(c.latitude)||Math.abs(c.latitude)>90||!Number.isFinite(c.longitude)||Math.abs(c.longitude)>180||!Number.isFinite(at)||this.now()-at>120000||at-this.now()>30000)return;
      if(Number.isFinite(c.accuracy)&&c.accuracy>5000){this.state('imprecise');return;}
      this.pending={latitude:c.latitude,longitude:c.longitude,accuracy:c.accuracy,timestamp:at,epoch};this.pump();
    }
    pump(){
      if(!this.enabled||!this.visible||this.busy||!this.pending)return;
      const fix=this.pending;
      if(fix.epoch!==this.epoch||this.now()-fix.timestamp>120000){this.pending=null;return;}
      if(this.last&&distance(this.last,fix)<this.movement&&this.now()-this.last.savedAt<this.heartbeat){this.pending=null;this.state('following');return;}
      const wait=this.min-(this.now()-this.attempt);
      if(wait>0){if(this.timer==null)this.timer=this.delay(()=>{this.timer=null;this.pump();},wait);return;}
      this.pending=null;this.busy=true;this.attempt=this.now();this.state('saving');
      const current=()=>this.enabled&&this.visible&&this.epoch===fix.epoch;
      Promise.resolve().then(()=>current()?this.upload(fix,current):false).then(saved=>{
        if(current()&&saved!==false){this.last={...fix,savedAt:this.now()};this.state('following');}
      }).catch(()=>{if(current()){this.pending=this.pending||fix;this.state('offline');}}).finally(()=>{this.busy=false;this.pump();});
    }
  }
  root.PaperLocationTracker={Tracker,distance};
})(typeof window==='undefined'?globalThis:window);
