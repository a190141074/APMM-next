// 启动恢复服务直接使用传输层，不初始化工作区、外观或业务查询。
import {native,invoke,pickDirectory,windowAction} from "../ipc/transport";
export type StartupRecoveryState={ready:boolean;dataRoot:string;issues:string[];indexState:string;checkedAt:number};
export type RecoveryCheck={label:string;ok:boolean;detail:string};
export type RecoveryPreflight={source:string;destination:string;files:number;bytes:number;requiredBytes:number;availableBytes:number;sourceIdentity:string;indexHash:string;checks:RecoveryCheck[];ready:boolean;sourceProtected:boolean;safetyPointsProtected:boolean};
export const startupRecoveryService={
  status:():Promise<StartupRecoveryState>=>native?invoke("startup_recovery_status"):Promise.resolve({ready:true,dataRoot:"",issues:[],indexState:"preview",checkedAt:0}),
  retry:():Promise<StartupRecoveryState>=>invoke("startup_recovery_retry"),
  preflight:(source:string):Promise<RecoveryPreflight>=>invoke("startup_recovery_preflight",{source}),
  reveal:(category:"data"|"logs"):Promise<void>=>invoke("startup_recovery_reveal",{category}),
  chooseSource:async():Promise<string|null>=>{const path=await pickDirectory();return typeof path==="string"?path:null;},
  close:()=>windowAction("close"),
};
