const mongoose=require('mongoose');
const schema=new mongoose.Schema({userId:{type:mongoose.Schema.Types.ObjectId,required:true},company:String,identityKey:{type:String,required:true,default:function(){return require('node:crypto').createHash('sha256').update(String(this.company||'').toLowerCase().replace(/[^a-z0-9]/g,'')+'|'+String(this.careersUrl||'')).digest('hex');}},employerDomain:{type:String,default:null},domain:{type:String,required:true},careersUrl:{type:String,required:true},region:String,regionPriority:{type:Number,default:0},portalStatus:{type:String,default:'mapped'},priority:{type:Number,default:0},state:{type:String,enum:['queued','running','complete','failed'],default:'queued'},nextScanAt:{type:Date,default:Date.now},leaseToken:String,leaseUntil:Date,lastScannedAt:Date,lastContactScanAt:Date,nextContactScanAt:Date,contactLeaseUntil:Date,contactLeaseToken:String,contactLastError:String,lastError:String,lastRequests:Number,lastFound:Number},{timestamps:true});
schema.index({userId:1,identityKey:1},{unique:true});schema.index({userId:1,nextScanAt:1,state:1});
schema.add({
  lastContactAttemptAt: Date,
  lastContactCoverage: {
    status: String,
    requests: Number,
    published: Number,
    inferred: Number,
    people: Number,
    added: Number
  },
  contactRetryAt: Date,
  lastContactTrigger: {
    title: String,
    jobId: mongoose.Schema.Types.ObjectId,
    refreshedAt: Date
  },
  lastScanStatus: String,
  lastBoardCoverage: { type: new mongoose.Schema({
    listed: Number, india: Number, details: Number, remaining: Number
  }, { _id: false }), default: undefined },
  greenhouseDetailCursors: mongoose.Schema.Types.Mixed,
  portalReview: {
    note: { type: String, maxlength: 300 },
    evidenceUrl: String,
    checkedAt: Date
  }
});
schema.index({userId:1,nextContactScanAt:1,regionPriority:-1});
module.exports=mongoose.model('CareerWatchTask',schema);
