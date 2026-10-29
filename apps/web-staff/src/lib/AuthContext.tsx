// [WEB-STAFF-LOGIN: ADD] Session in memory + HttpOnly refresh cookie for page reload.
import {createContext,useCallback,useContext,useEffect,useMemo,useState,type ReactNode} from 'react';
import {loginStaff,logoutStaff,refreshStaffSession,type Credentials,type StaffAccount} from './auth.api';

type SessionState=
  | {status:'loading';account:null}
  | {status:'guest';account:null}
  | {status:'authenticated';account:StaffAccount};
interface AuthContextType {
  session:SessionState;
  signIn:(credentials:Credentials)=>Promise<void>;
  signOut:()=>Promise<void>;
}
const AuthContext=createContext<AuthContextType|null>(null);
export function AuthProvider({children}:{children:ReactNode}) {
  const [session,setSession]=useState<SessionState>({status:'loading',account:null});
  useEffect(()=>{
    let active=true;
    refreshStaffSession()
      .then(account=>{if(active)setSession({status:'authenticated',account});})
      .catch(()=>{if(active)setSession({status:'guest',account:null});});
    return ()=>{active=false;};
  },[]);
  useEffect(()=>{
    const expired=()=>setSession({status:'guest',account:null});
    window.addEventListener('shms:auth-expired',expired);
    return ()=>window.removeEventListener('shms:auth-expired',expired);
  },[]);
  const signIn=useCallback(async(credentials:Credentials)=>{
    const account=await loginStaff(credentials);
    setSession({status:'authenticated',account});
  },[]);
  const signOut=useCallback(async()=>{
    await logoutStaff();
    setSession({status:'guest',account:null});
  },[]);
  const value=useMemo<AuthContextType>(()=>({session,signIn,signOut}),[session,signIn,signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth():AuthContextType {
  const ctx=useContext(AuthContext);
  if(!ctx)throw new Error('useAuth cần nằm trong AuthProvider');
  return ctx;
}
